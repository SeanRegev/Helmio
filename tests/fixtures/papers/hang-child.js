// A child that never finishes (for the PDF process tests).
setInterval(() => {}, 1000);
while (true) { /* busy as well, so even its own timers cannot run */ }
