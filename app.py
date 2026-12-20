"""GoldenHour Alert - prototype server.

Receives crash alerts from the phone app, ranks hospitals, builds the SMS text
and keeps alerts in memory for the responder dashboard.

Run:  python app.py        (HTTP, for laptop testing)
      HTTPS=1 python app.py (HTTPS with a self-signed cert, needed for phone
                             motion sensors; requires `pip install cryptography`)
"""
import json
import math
import os
import threading
from datetime import datetime, timezone

from flask import Flask, jsonify, request, send_from_directory

BASE = os.path.dirname(os.path.abspath(__file__))
app = Flask(__name__, static_folder=os.path.join(BASE, "static"), static_url_path="/static")

LOCK = threading.Lock()
ALERTS = []  # in memory only; restarting the server clears them
MAX_ALERTS = 200

# trauma_level: 1 = full trauma centre, 2 = partial, 3 = basic, 0 = none/unknown.
# For High severity alerts, hospitals with a lower trauma level get a distance
# penalty (in km) so a farther trauma centre can outrank a nearer basic clinic.
TRAUMA_PENALTY_KM = {1: 0, 2: 10, 3: 25, 0: 60}
SEVERITIES = {"Low", "Medium", "High"}

with open(os.path.join(BASE, "hospitals.json"), encoding="utf-8") as fh:
    HOSPITALS = json.load(fh)


def haversine_km(lat1, lon1, lat2, lon2):
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = p2 - p1
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def rank_hospitals(lat, lon, severity, limit=3):
    ranked = []
    for h in HOSPITALS:
        d = haversine_km(lat, lon, h["lat"], h["lon"])
        score = d
        if severity == "High":
            score += TRAUMA_PENALTY_KM.get(h.get("trauma_level", 0), 60)
        ranked.append(
            {
                "name": h["name"],
                "phone": h.get("phone", ""),
                "trauma_level": h.get("trauma_level", 0),
                "distance_km": round(d, 1),
                "score": round(score, 1),
            }
        )
    ranked.sort(key=lambda x: x["score"])
    return ranked[:limit]


def build_sms(lat, lon, severity, hospital_name, when):
    return (
        f"GOLDENHOUR ALERT: possible crash, severity {severity}. "
        f"Location: https://maps.google.com/?q={lat:.5f},{lon:.5f} "
        f"Suggested hospital: {hospital_name}. Time: {when}"
    )


def parse_float(value, low, high):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if math.isnan(number) or number < low or number > high:
        return None
    return number


@app.get("/")
def index():
    return send_from_directory(app.static_folder, "index.html")


@app.get("/dashboard")
def dashboard():
    return send_from_directory(app.static_folder, "dashboard.html")


@app.get("/api/health")
def health():
    return jsonify({"ok": True, "hospitals": len(HOSPITALS)})


@app.post("/api/alert")
def alert():
    data = request.get_json(silent=True) or {}
    lat = parse_float(data.get("lat"), -90, 90)
    lon = parse_float(data.get("lon"), -180, 180)
    severity = data.get("severity")
    if lat is None or lon is None or severity not in SEVERITIES:
        return jsonify({"error": "lat, lon and severity (Low/Medium/High) are required"}), 400

    peak = parse_float(data.get("peak"), 0, 1000)
    speed = parse_float(data.get("speed_kmh"), 0, 500)
    when = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")

    hospitals = rank_hospitals(lat, lon, severity)
    top = hospitals[0]["name"] if hospitals else "none on file"
    sms_text = build_sms(lat, lon, severity, top, when)

    record = {
        "time": when,
        "lat": lat,
        "lon": lon,
        "severity": severity,
        "peak": peak,
        "speed_kmh": speed,
        "demo_location": bool(data.get("demo_location")),
        "simulated": bool(data.get("simulated")),
        "hospitals": hospitals,
        "sms_text": sms_text,
    }
    with LOCK:
        ALERTS.insert(0, record)
        del ALERTS[MAX_ALERTS:]

    # Prototype: the SMS is only built and logged, not sent. A real deployment
    # would pass sms_text to an SMS gateway here.
    app.logger.info("SMS (simulated): %s", sms_text)
    return jsonify({"ok": True, "hospitals": hospitals, "sms_text": sms_text})


@app.get("/api/alerts")
def alerts():
    with LOCK:
        return jsonify(list(ALERTS))


if __name__ == "__main__":
    ssl_context = "adhoc" if os.environ.get("HTTPS") else None
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 5000)), ssl_context=ssl_context)
