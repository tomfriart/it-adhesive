// Apply the stored theme before first paint to prevent a flash of the
// default theme. Kept as an external file so the SPA can run under a CSP
// without 'unsafe-inline' scripts.
try {
  var t = JSON.parse(localStorage.getItem("itadhesive-theme") || "{}");
  var m = t.mode || "dark";
  if (t.v === undefined && m === "light") m = "dark";
  document.documentElement.dataset.mode = m;
  document.documentElement.dataset.accent = t.accent || "blue";
} catch (e) {
  document.documentElement.dataset.mode = "dark";
  document.documentElement.dataset.accent = "blue";
}
