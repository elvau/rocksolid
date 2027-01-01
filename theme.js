// Dunkel ist Standard. Wer hell will, schaltet oben rechts um, der Browser merkt es sich.
// Kein Modul: läuft vor dem ersten Zeichnen, sonst blitzt beim Laden kurz das andere Design auf.
{
  const root = document.documentElement;
  try { root.dataset.theme = localStorage.getItem('design') ?? 'dark'; } catch { /* Speicher gesperrt: dunkel */ }
  addEventListener('DOMContentLoaded', () => {
    const button = document.getElementById('theme');
    const show = () => button.setAttribute('aria-pressed', String(root.dataset.theme === 'light'));
    show();
    button.addEventListener('click', () => {
      root.dataset.theme = root.dataset.theme === 'light' ? 'dark' : 'light';
      show();
      try { localStorage.setItem('design', root.dataset.theme); } catch { /* gilt dann nur für diese Seite */ }
    });
  });
}
