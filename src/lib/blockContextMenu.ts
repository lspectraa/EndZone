/** The webview's own right-click menu stays off. The app's menus still open. */
export function blockNativeContextMenu(): void {
  document.addEventListener('contextmenu', (e) => {
    e.preventDefault();
  });
}
