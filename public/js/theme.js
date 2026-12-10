/*
 * Modo claro / oscuro (sitio público y panel).
 * Se carga en el <head> sin defer para aplicar el tema antes de pintar la página (sin parpadeo).
 * Sin elección guardada, sigue la preferencia del sistema. La elección es solo una preferencia
 * visual del navegador: no guarda ningún dato del negocio.
 */
(function () {
  'use strict';
  var KEY = 'ql-theme';
  var root = document.documentElement;
  var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function saved() {
    try { var t = localStorage.getItem(KEY); return t === 'light' || t === 'dark' ? t : null; } catch (e) { return null; }
  }
  function system() { return media && media.matches ? 'dark' : 'light'; }

  function apply(theme) {
    root.setAttribute('data-theme', theme);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#0f0c09' : '#16120e');
    var label = theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro';
    var buttons = document.querySelectorAll('[data-theme-toggle]');
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].setAttribute('aria-label', label);
      buttons[i].setAttribute('title', label);
      buttons[i].setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false');
    }
  }

  apply(saved() || system());

  // Si la persona no eligió, acompaña los cambios del sistema.
  if (media && media.addEventListener) {
    media.addEventListener('change', function () { if (!saved()) apply(system()); });
  }

  document.addEventListener('DOMContentLoaded', function () { apply(root.getAttribute('data-theme')); });
  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('[data-theme-toggle]');
    if (!btn) return;
    var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(KEY, next); } catch (err) { /* modo privado: se aplica igual */ }
    apply(next);
  });
})();
