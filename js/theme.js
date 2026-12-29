/* Apply the saved theme before first paint (dark is the default). */
(function () {
    try {
        if (localStorage.getItem('pod-theme') === 'light') {
            document.documentElement.classList.remove('dark');
        }
    } catch (e) { /* default stays dark */ }
})();
