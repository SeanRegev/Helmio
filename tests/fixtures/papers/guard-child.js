// A child that blocks forever, with the self-ending guard from child-guard.js (for the PDF process tests).
require('../../../packages/core/src/research/child-guard').endSelfAfter(400);
while (true) { /* blocked: only a thread other than this one can end it */ }
