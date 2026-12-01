const { contextBridge, ipcRenderer, webUtils } = require('electron');

const invoke = async (ch, ...args) => {
  const r = await ipcRenderer.invoke(ch, ...args);
  if (!r.ok) throw new Error(r.error);
  return r.data;
};
const on = (ch, fn) => { const h = (_e, d) => fn(d); ipcRenderer.on(ch, h); return () => ipcRenderer.removeListener(ch, h); };

contextBridge.exposeInMainWorld('api', {
  init: () => invoke('app:init'),
  saveSettings: (p) => invoke('settings:save', p),
  checkSystem: (force) => invoke('sys:check', force),
  pickVideos: () => invoke('dialog:videos'),
  pickFolderVideos: () => invoke('dialog:folderVideos'),
  pickDir: (def) => invoke('dialog:dir', def),
  pickFile: (kind) => invoke('dialog:file', kind),
  filterVideos: (list) => invoke('files:filter', list),
  pathForFile: (f) => webUtils.getPathForFile(f),
  installStt: (m) => invoke('stt:install', m),
  useStt: (m) => invoke('stt:use', m),
  downloadUrl: (u, q) => invoke('url:download', u, q),
  cancelDownload: () => invoke('url:cancel'),
  expandUrl: (u) => invoke('url:expand', u),
  updateYtdlp: () => invoke('url:update'),
  downloadDir: () => invoke('url:dir'),
  geminiModels: (k) => invoke('gemini:models', k),
  rewriteTitle: (t) => invoke('gemini:rewrite', t),
  startJob: (o) => invoke('job:start', o),
  cancelJob: () => invoke('job:cancel'),
  grabFrame: (f, t) => invoke('frame:grab', f, t),
  loadSource: (f) => invoke('source:load', f),
  sourceChat: (f, t0, t1, max) => invoke('source:chat', f, t0, t1, max),
  sourceSubs: (f, t0, t1) => invoke('source:subs', f, t0, t1),
  listOutputs: () => invoke('outputs:list'),
  getClip: (f) => invoke('outputs:get', f),
  reexport: (f, p) => invoke('outputs:reexport', f, p),
  removeClip: (f) => invoke('outputs:removeClip', f),
  removeGroup: (d) => invoke('outputs:removeGroup', d),
  openPath: (p) => invoke('shell:open', p),
  showItem: (p) => invoke('shell:show', p),
  openExternal: (u) => invoke('shell:external', u),
  saveLog: (t) => invoke('log:save', t),
  on,
  sendOverlay: (payload) => ipcRenderer.send('overlay:result', payload),
  testMode: !!process.env.SS_SHOT, // automated UI checks only
});
