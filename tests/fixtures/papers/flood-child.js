// A child that writes without end (for the PDF process tests).
const chunk = 'x'.repeat(65536);
(function again() { while (process.stdout.write(chunk)); process.stdout.once('drain', again); })();
