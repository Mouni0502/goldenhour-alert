// GoldenHour Alert - phone app logic (no libraries).
// Flow: monitor motion -> impact -> stillness -> 10 s countdown -> alert (server, or SMS fallback).

const GRAVITY = 9.81;
const CFG = {
  stillBand: 1.5,      // m/s^2 around gravity that counts as "not moving"
  stillMs: 3000,       // must stay still this long after impact
  watchMs: 8000,       // give up watching if the phone keeps moving (not a crash)
  countdownS: 10,
  fetchTimeoutMs: 5000,
};
const DEMO_POS = { lat: 20.2961, lon: 85.8245 }; // used only when there is no GPS fix

const $ = (id) => document.getElementById(id);
let state = "IDLE"; // IDLE | MONITORING | IMPACT_WATCH | COUNTDOWN | SENT
let threshold = 30;
let peak = 0, impactAt = 0, stillSince = null, speedAtImpact = 0;
let lastPos = null, lastSpeedKmh = 0;
let countdownTimer = null, wakeLock = null, lastAlert = null;

// ---------- helpers ----------
function setStatus(text) { $("status").textContent = text; }

function beep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    osc.frequency.value = 880;
    osc.connect(ctx.destination);
    osc.start();
    setTimeout(() => { osc.stop(); ctx.close(); }, 200);
  } catch (e) { /* audio not available */ }
}

function severityOf(peakMs2, speedKmh) {
  // Untuned starting rules. Adjust after testing and document the final values.
  let score = 0;
  if (peakMs2 >= 50) score += 2; else if (peakMs2 >= 40) score += 1;
  if (speedKmh >= 40) score += 2; else if (speedKmh >= 20) score += 1;
  return score >= 4 ? "High" : score >= 2 ? "Medium" : "Low";
}

// ---------- GPS ----------
function startGps() {
  if (!navigator.geolocation) { $("gps").textContent = "unsupported"; return; }
  navigator.geolocation.watchPosition(
    (p) => {
      lastPos = { lat: p.coords.latitude, lon: p.coords.longitude };
      if (typeof p.coords.speed === "number" && p.coords.speed >= 0) lastSpeedKmh = p.coords.speed * 3.6;
      $("gps").textContent = "fix";
      $("spd").textContent = lastSpeedKmh.toFixed(0);
    },
    () => { $("gps").textContent = "no fix"; },
    { enableHighAccuracy: true, maximumAge: 2000, timeout: 10000 }
  );
}

// ---------- motion detection ----------
function onMotion(e) {
  const a = e.accelerationIncludingGravity;
  if (!a || a.x == null) return;
  const mag = Math.hypot(a.x, a.y, a.z);
  const now = Date.now();
  $("mag").textContent = mag.toFixed(1);

  if (state === "MONITORING") {
    if (mag > threshold) {
      state = "IMPACT_WATCH";
      peak = mag; impactAt = now; stillSince = null; speedAtImpact = lastSpeedKmh;
      setStatus("Impact - checking");
    }
  } else if (state === "IMPACT_WATCH") {
    peak = Math.max(peak, mag);
    if (Math.abs(mag - GRAVITY) < CFG.stillBand) {
      if (stillSince === null) stillSince = now;
      if (now - stillSince >= CFG.stillMs) startCountdown(false);
    } else {
      stillSince = null;
    }
    if (state === "IMPACT_WATCH" && now - impactAt > CFG.watchMs) {
      state = "MONITORING"; // kept moving: treat as a bump, not a crash
      setStatus("Monitoring");
    }
  }
}

async function startMonitoring() {
  if (typeof DeviceMotionEvent === "undefined") {
    $("sensorNote").textContent = "Motion sensors not available here. Use Simulate crash.";
    return;
  }
  if (typeof DeviceMotionEvent.requestPermission === "function") {
    try {
      const res = await DeviceMotionEvent.requestPermission();
      if (res !== "granted") { $("sensorNote").textContent = "Motion permission denied."; return; }
    } catch (e) { $("sensorNote").textContent = "Could not get motion permission."; return; }
  }
  if (!window.isSecureContext) {
    $("sensorNote").textContent = "Phone sensors need HTTPS. See the README (HTTPS=1 or a tunnel).";
  }
  window.addEventListener("devicemotion", onMotion);
  try { wakeLock = await navigator.wakeLock.request("screen"); } catch (e) { /* optional */ }
  startGps();
  state = "MONITORING";
  setStatus("Monitoring");
  $("start").disabled = true;
}

// ---------- countdown ----------
function startCountdown(simulated) {
  if (state === "COUNTDOWN" || state === "SENT") return;
  if (simulated) { peak = 55; speedAtImpact = Math.max(lastSpeedKmh, 45); }
  state = "COUNTDOWN";
  setStatus("Countdown");
  let left = CFG.countdownS;
  $("count").textContent = left;
  $("overlay").classList.add("show");
  const tick = () => {
    beep();
    if (navigator.vibrate) navigator.vibrate(300);
    $("count").textContent = left;
  };
  tick();
  countdownTimer = setInterval(() => {
    left -= 1;
    if (left <= 0) {
      clearInterval(countdownTimer);
      $("overlay").classList.remove("show");
      sendAlert(simulated);
    } else {
      tick();
    }
  }, 1000);
}

function cancelCountdown() {
  clearInterval(countdownTimer);
  $("overlay").classList.remove("show");
  state = $("start").disabled ? "MONITORING" : "IDLE";
  setStatus(state === "MONITORING" ? "Monitoring" : "Idle");
}

// ---------- alert ----------
async function sendAlert(simulated) {
  state = "SENT";
  setStatus("Alert sent");
  const pos = lastPos || DEMO_POS;
  const payload = {
    lat: pos.lat, lon: pos.lon,
    severity: severityOf(peak, speedAtImpact),
    peak: Number(peak.toFixed(1)),
    speed_kmh: Number(speedAtImpact.toFixed(0)),
    demo_location: !lastPos,
    simulated: !!simulated,
  };
  lastAlert = payload;
  showResult(payload, null);

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), CFG.fetchTimeoutMs);
    const res = await fetch("/api/alert", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error("server " + res.status);
    showResult(payload, await res.json());
  } catch (err) {
    showFallback(payload);
  }
  $("guideCard").hidden = false;
  renderGuide();
  speakGuide();
}

function showResult(payload, server) {
  $("resultCard").hidden = false;
  $("resTitle").textContent = "Severity: " + payload.severity;
  const demo = payload.demo_location ? " (demo location, no GPS fix)" : "";
  if (!server) {
    $("resBody").textContent = "Sending alert..." + demo;
    return;
  }
  $("resBody").textContent = "Alert received by the server" + demo + ". Suggested hospitals:";
  const list = $("hospList");
  list.textContent = "";
  server.hospitals.forEach((h) => {
    const li = document.createElement("li");
    li.textContent = h.name + " - " + h.distance_km + " km (trauma level " + h.trauma_level + ")";
    list.appendChild(li);
  });
}

function showFallback(payload) {
  const contact = $("contact").value.trim();
  const body = "GOLDENHOUR ALERT: possible crash, severity " + payload.severity +
    ". Location: https://maps.google.com/?q=" + payload.lat.toFixed(5) + "," + payload.lon.toFixed(5);
  $("resBody").textContent = "No connection to the server. Use the SMS fallback below.";
  $("hospList").textContent = "";
  const link = $("smsLink");
  link.href = "sms:" + encodeURIComponent(contact) + "?body=" + encodeURIComponent(body);
  link.hidden = false;
  if (contact) {
    // Browsers cannot send SMS silently; this opens the messages app with the text filled in.
    window.location.href = link.href;
  } else {
    $("resBody").textContent += " Enter an emergency contact number first.";
  }
}

// ---------- first-aid voice guide ----------
const GUIDE = {
  en: {
    voice: "en-IN",
    steps: [
      "Stay calm. Check that the area is safe. Call 112 if help has not been called.",
      "Do not move the injured person unless there is danger such as fire or traffic.",
      "Do not remove the helmet.",
      "If there is bleeding, press firmly on the wound with a clean cloth.",
      "Stay with the person until help arrives.",
    ],
  },
  hi: {
    voice: "hi-IN",
    steps: [
      "शांत रहें। देखें कि जगह सुरक्षित है। अगर मदद नहीं बुलाई गई है तो 112 पर कॉल करें।",
      "घायल व्यक्ति को तब तक न हिलाएं जब तक आग या ट्रैफिक जैसा खतरा न हो।",
      "हेलमेट न उतारें।",
      "अगर खून बह रहा है तो साफ कपड़े से घाव को कसकर दबाएं।",
      "मदद आने तक व्यक्ति के साथ रहें।",
    ],
  },
  or: {
    voice: "or-IN",
    steps: [
      "ଶାନ୍ତ ରୁହନ୍ତୁ। ସ୍ଥାନଟି ସୁରକ୍ଷିତ କି ନାହିଁ ଦେଖନ୍ତୁ। ସାହାଯ୍ୟ ଡକା ହୋଇ ନଥିଲେ ୧୧୨ କୁ ଫୋନ୍ କରନ୍ତୁ।",
      "ଅଗ୍ନି କିମ୍ବା ଟ୍ରାଫିକ୍ ଭଳି ବିପଦ ନଥିଲେ ଆହତ ବ୍ୟକ୍ତିଙ୍କୁ ଘୁଞ୍ଚାନ୍ତୁ ନାହିଁ।",
      "ହେଲମେଟ୍ ଖୋଲନ୍ତୁ ନାହିଁ।",
      "ରକ୍ତ ବାହାରୁଥିଲେ ସଫା କପଡ଼ାରେ କ୍ଷତକୁ ଜୋରରେ ଦବାନ୍ତୁ।",
      "ସାହାଯ୍ୟ ନଆସିବା ପର୍ଯ୍ୟନ୍ତ ବ୍ୟକ୍ତିଙ୍କ ସହିତ ରୁହନ୍ତୁ।",
    ],
  },
};

function renderGuide() {
  const g = GUIDE[$("lang").value];
  const ol = $("guideSteps");
  ol.textContent = "";
  g.steps.forEach((s) => {
    const li = document.createElement("li");
    li.textContent = s;
    ol.appendChild(li);
  });
}

function speakGuide() {
  if (!("speechSynthesis" in window)) return;
  const g = GUIDE[$("lang").value];
  speechSynthesis.cancel();
  g.steps.forEach((text) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = g.voice;
    speechSynthesis.speak(u);
  });
}

// ---------- wiring ----------
$("start").addEventListener("click", startMonitoring);
$("sim").addEventListener("click", () => { startGps(); startCountdown(true); });
$("cancel").addEventListener("click", cancelCountdown);
$("speak").addEventListener("click", () => { renderGuide(); speakGuide(); });
$("stopSpeak").addEventListener("click", () => speechSynthesis.cancel());
$("lang").addEventListener("change", renderGuide);
$("thr").addEventListener("input", (e) => {
  threshold = Number(e.target.value);
  $("thrVal").textContent = threshold;
});
$("contact").value = localStorage.getItem("gh_contact") || "";
$("contact").addEventListener("change", (e) => localStorage.setItem("gh_contact", e.target.value));
