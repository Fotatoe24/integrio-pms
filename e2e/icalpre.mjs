// Preloaded into the app for the iCal test: https://www.airbnb.com/calendar/ical/itest-* is
// answered by the test's local feed server instead of Airbnb. Everything else is untouched,
// so the URL checks, DNS check and redirect checks in lib/ical-url.ts still run for real.
const real = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.startsWith("https://www.airbnb.com/calendar/ical/itest-")) {
    return real("http://127.0.0.1:5556" + new URL(url).pathname, init);
  }
  return real(input, init);
};
