(function () {
    var target = '/play' + (window.location.search || '') + (window.location.hash || '');
    window.location.replace(target);
})();
