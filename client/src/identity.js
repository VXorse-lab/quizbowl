// A stable per-browser player key lets you refresh or reconnect without losing your score.
export function getPlayerKey() {
  let k = localStorage.getItem('qb-player-key');
  if (!k) {
    k = crypto.randomUUID();
    localStorage.setItem('qb-player-key', k);
  }
  return k;
}
export const getSavedName = () => localStorage.getItem('qb-player-name') || '';
export const saveName = (n) => localStorage.setItem('qb-player-name', n);
