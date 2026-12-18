(function () {
  try {
    var key = 'maplestack.theme.v1';
    var saved = window.localStorage.getItem(key);
    var theme =
      saved === 'light' || saved === 'dark'
        ? saved
        : window.matchMedia &&
            window.matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light';
    document.documentElement.dataset.theme = theme;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#101a17' : '#FBF2DE');
  } catch (error) {
    document.documentElement.dataset.theme = 'light';
  }
})();
