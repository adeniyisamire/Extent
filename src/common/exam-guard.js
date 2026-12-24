// exam-guard.js - Extent switches itself off on exam and quiz-attempt pages.
// Loaded both as a content script (classic) and by the service worker (module),
// so it only sets one global and exports nothing. The service worker enforces it,
// and also checks the frames inside a page, where many courses embed their quizzes.
(() => {
  const HOSTS = [
    'respondus.com', 'proctorio.com', 'proctoru.com', 'meazurelearning.com', 'honorlock.com',
    'examsoft.com', 'examity.com', 'examplify.com', 'proctortrack.com', 'psiexams.com',
    'bluebook.app.collegeboard.org', 'apclassroom.collegeboard.org',
  ];
  const PATHS = [
    /\/courses\/\d+\/quizzes\/\d+\/take/i, // Canvas
    /\/mod\/quiz\/(attempt|startattempt|summary)\.php/i, // Moodle
    /\/assessments?\/[^/]+\/.*attempt/i, // Blackboard Ultra
    /\/d2l\/lms\/quizzing\/user\/attempt/i, // Brightspace
    /take-?assessment/i,
  ];
  globalThis.extentIsExamPage = (href) => {
    let u;
    try { u = new URL(href); } catch { return false; }
    const h = u.hostname.toLowerCase();
    if (HOSTS.some((d) => h === d || h.endsWith('.' + d))) return true;
    if (/(^|\.)quiz-lti[\w-]*\.instructure\.com$/.test(h)) return true; // Canvas New Quizzes
    return PATHS.some((re) => re.test(u.pathname));
  };
})();
