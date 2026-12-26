// The limit applies to the entire application for ONE OS/architecture.
// Count the download and every regular file after extraction, including
// helpers, system-view loader, icons, signatures and third-party notices.
export const appLimit=5_000_000;
export function enforceBudget(label,bytes){
  if(!Number.isSafeInteger(bytes)||bytes<1||bytes>appLimit)
    throw new Error(label+' 占用 '+bytes+' 字节，主程序上限为 '+appLimit+' 字节。');
}
export const webFiles=['panel.html','panel.css','overlay.html','app.js','images/icon.png'];
export const macImages=['amber.png','crosshair.png','trayTemplate@2x.png'];
