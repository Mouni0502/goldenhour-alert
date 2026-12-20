# GoldenHour Alert (prototype)

Theme: Emergency Care that Saves Crash Victims.

A phone-based crash alarm for rural two-wheeler riders. It detects an impact followed by stillness, gives a 10-second "I'm OK" cancel countdown, scores severity, then alerts a server (which ranks hospitals) or, with no connection, opens an SMS with a map link. Bystanders get a voice first-aid guide in English, Hindi or Odia.

## What is real and what is simulated

| Part | Status in this prototype |
| --- | --- |
| Crash detection from phone motion sensors | Real (browser DeviceMotion API); thresholds are untuned starting values |
| 10-second cancel countdown, sound and vibration | Real |
| Severity score (Low / Medium / High) | Real, simple rule from peak impact and speed |
| Hospital ranking with trauma-level preference | Real logic, but `hospitals.json` holds SAMPLE entries you must replace with real data |
| SMS fallback | Opens the phone's messaging app with the text filled in; the user must tap Send |
| Server SMS | Simulated: text is built and logged, not sent |
| Voice first aid | Real text-to-speech; Odia text is a draft that needs native-speaker and medical review |

## Run it

Requires Python 3.9+.

```bash
pip install -r requirements.txt
python app.py
```

Open http://localhost:5000 on your laptop and press **Simulate crash**. This path needs no sensors and is the safest for the demo video. Open http://localhost:5000/dashboard in another tab to see the responder view.

### On a phone (real sensors)

Phone browsers only give motion data on HTTPS pages.

1. Put the phone and laptop on the same Wi-Fi.
2. Run `HTTPS=1 python app.py` (on Windows PowerShell: `$env:HTTPS=1; python app.py`).
3. Open `https://<laptop-ip>:5000` on the phone and accept the certificate warning.
4. Tap **Start monitoring**, allow motion and location, then drop the phone onto a soft surface (a bed or cushion) and leave it still.

Alternative: expose the server with a tunnel tool (for example ngrok or cloudflared) and open the HTTPS address it gives.

## Test the server

```bash
python -m unittest discover -s tests
```

## Test plan (fill in your real numbers)

| Test | Trials | Result |
| --- | --- | --- |
| Soft drop then stillness is detected | 6 | Detected 3 of 6 |
| Bumps, walking, phone dropped and picked up (false alarms) | 5 | 1 false alarm when phone dropped and picked up |
| Cancel button stops the alert | 4 | Worked 4 of 4 |
| Server path delivers alert to the dashboard | 3 | appeared 3 of 3 |
| SMS fallback with Wi-Fi/data off | 3 | Messages app opened 3 of 3 and location error 1 of 3 |

Report failures honestly, including low-impact falls, night, rain and rough road.

## Known limitations

- A web page stops sensing if the phone locks or the browser is closed. A real product needs a native Android service.
- Browsers cannot send SMS silently.
- Thresholds were not tuned on real riding data. Pothole shocks can cause false alarms and slow low-impact falls can be missed.
- No signal at all means no alert until coverage returns.
- Hospital trauma levels must come from an official source and be kept current.

## Files

- `app.py`: Flask server, hospital ranking, alert API
- `static/index.html`, `static/app.js`: phone app
- `static/dashboard.html`: responder view
- `hospitals.json`: SAMPLE hospital list (replace)
- `tests/test_server.py`: server tests

## Credits

Python, Flask, and the browser DeviceMotion, Geolocation, Web Audio and Speech Synthesis APIs. Add every other library, dataset and source you use.
