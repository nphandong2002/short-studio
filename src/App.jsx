import { useEffect, useRef, useState, useCallback } from 'react';
import Icon from './components/Icon.jsx';
import LogPanel from './components/LogPanel.jsx';
import { StatusJob } from './components/JobProgress.jsx';
import Preview from './components/Preview.jsx';
import { Modal, Btn, Field } from './components/ui.jsx';
import CreateView from './views/CreateView.jsx';
import OutputView from './views/OutputView.jsx';
import GeminiView from './views/GeminiView.jsx';
import SettingsView from './views/SettingsView.jsx';
import { mergeDesign, rasterizeOverlay } from './lib/design.js';

const NAV = [
  { id: 'create', name: 'Tạo Short', icon: 'clapper' },
  { id: 'gemini', name: 'Gemini AI', icon: 'sparkles' },
  { id: 'output', name: 'Đầu ra', icon: 'folderOut' },
  { id: 'settings', name: 'Cài đặt', icon: 'sliders' },
];

const maskKey = (k) => (k.length <= 2 ? k : k[0] + '*****' + k[k.length - 1]);

export default function App() {
  const [ready, setReady] = useState(false);
  const [settings, setSettings] = useState(null);
  const [system, setSystem] = useState(null);
  const [logs, setLogs] = useState([]);
  const [job, setJob] = useState(null);
  const [view, setView] = useState('create');
  const [design, setDesign] = useState(null);
  const [files, setFiles] = useState([]);
  const [frame, setFrame] = useState(null);
  const [linkMeta, setLinkMeta] = useState({});
  const [logOpen, setLogOpen] = useState(true);
  const [keyOpen, setKeyOpen] = useState(false);
  const [keyInput, setKeyInput] = useState('');
  const [toasts, setToasts] = useState([]);
  const [outCount, setOutCount] = useState(0);
  const [outKey, setOutKey] = useState(0);
  const designRef = useRef(null);

  const toast = useCallback((msg, kind = 'ok') => {
    const id = Math.random();
    setToasts((t) => [...t, { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3500);
  }, []);

  const saveSettings = useCallback(async (patch) => {
    setSettings((s) => ({ ...s, ...patch }));
    const s = await window.api.saveSettings(patch);
    setSettings(s);
    return s;
  }, []);

  const refreshOutCount = useCallback(async () => {
    try { const g = await window.api.listOutputs(); setOutCount(g.reduce((a, x) => a + x.clips.length, 0)); } catch {}
  }, []);

  useEffect(() => {
    if (!window.api) return;
    window.api.init().then((d) => {
      setSettings(d.settings); setLogs(d.logs); setJob(d.job); setSystem(d.system);
      setDesign(mergeDesign(d.settings.design));
      setReady(true);
    });
    refreshOutCount();
    const offs = [
      window.api.on('log', (e) => setLogs((l) => (l.length > 2000 ? [...l.slice(-1500), e] : [...l, e]))),
      window.api.on('job', setJob),
      window.api.on('sys:info', setSystem),
      window.api.on('outputs-changed', () => { refreshOutCount(); setOutKey((k) => k + 1); }),
      window.api.on('overlay:request', async ({ reqId, design: d, title }) => {
        try { window.api.sendOverlay({ reqId, dataUrl: await rasterizeOverlay(d, title) }); }
        catch (e) { window.api.sendOverlay({ reqId, error: e.message }); }
      }),
    ];
    return () => offs.forEach((f) => f());
  }, []);

  // persist design (debounced)
  useEffect(() => {
    if (!design || !ready) return;
    designRef.current = design;
    const t = setTimeout(() => window.api.saveSettings({ design: designRef.current }), 400);
    return () => clearTimeout(t);
  }, [design]);

  // preview frame: the manual editor's playhead if any, else the first selected video
  const [focus, setFocus] = useState(null); // {file, t} from the manual editor
  const [focusChat, setFocusChat] = useState(null);
  const [focusSub, setFocusSub] = useState('');
  const firstLocal = files.find((f) => !/^https?:/.test(f));
  useEffect(() => {
    let alive = true;
    const f = focus?.file || firstLocal;
    if (!f) { setFrame(null); setFocusChat(null); setFocusSub(''); return; }
    window.api.grabFrame(f, focus ? focus.t : undefined).then((r) => alive && setFrame(r)).catch(() => {});
    if (focus) {
      window.api.sourceChat(focus.file, focus.t - 90, focus.t, 30).then((m) => alive && setFocusChat(m?.length ? m : null)).catch(() => {});
      window.api.sourceSubs(focus.file, focus.t - 0.5, focus.t + 6).then((w) => alive && setFocusSub(w.slice(0, 12).map((x) => x.w).join(' '))).catch(() => {});
    } else { setFocusChat(null); setFocusSub(''); }
    return () => { alive = false; };
  }, [firstLocal, focus?.file, focus?.t]);

  // automated UI checks (SS_SHOT) can load files into the list
  if (window.api?.testMode) window.__ss = { setFiles, setDesign, setView };

  const recheck = async () => setSystem(await window.api.checkSystem(true));

  if (!window.api) return <div className="boot">Hãy mở bằng ứng dụng Electron (npm run dev).</div>;
  if (!ready) return <div className="boot">Đang khởi động Short Studio...</div>;

  const running = job?.running;
  const key = settings.licenseKey || '';
  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-logo"><Icon name="phone" size={18} /></span>
          <b>Short Studio</b>
          <span className="sep" />
          <span className="brand-sub">Cắt Highlight Video Dài</span>
          <span className="tag">AI Shorts</span>
        </div>
        <div className="grow" />
        <button className="license" onClick={() => { setKeyInput(key); setKeyOpen(true); }}>
          <Icon name="shield" size={15} />
          {key ? <><b>{maskKey(key)}</b><span className="sep" /><span className="mono">duration: lifetime</span></> : <b>Chưa nhập Key</b>}
          <span className="muted">Đổi Key</span>
        </button>
        <button className={'btn btn-ghost' + (logOpen ? ' active' : '')} onClick={() => setLogOpen(!logOpen)}><Icon name="terminal" /> Nhật ký</button>
      </header>

      <div className="body">
        <nav className="sidebar">
          {NAV.map((n) => (
            <button key={n.id} className={'nav' + (view === n.id ? ' on' : '')} onClick={() => setView(n.id)}>
              <Icon name={n.icon} size={19} />
              <span>{n.name}</span>
              {n.id === 'output' && outCount > 0 && <i className="nav-badge">{outCount > 99 ? '99+' : outCount}</i>}
              {n.id === 'create' && running && <i className="nav-dot" />}
            </button>
          ))}
        </nav>

        <main className="main">
          <div className="content">
            {view === 'create' && <CreateView settings={settings} saveSettings={saveSettings} design={design} setDesign={setDesign} files={files} setFiles={setFiles} linkMeta={linkMeta} setLinkMeta={setLinkMeta} job={job} toast={toast} frame={frame} onFocus={setFocus} />}
            {view === 'gemini' && <GeminiView settings={settings} saveSettings={saveSettings} toast={toast} recheck={recheck} />}
            {view === 'output' && <OutputView toast={toast} refreshKey={outKey} />}
            {view === 'settings' && <SettingsView settings={settings} saveSettings={saveSettings} system={system} setSystem={setSystem} toast={toast} />}
          </div>
          {logOpen && <LogPanel logs={logs} onClear={() => setLogs([])} toast={toast} />}
        </main>

        {view === 'create' && <Preview design={design} setDesign={setDesign} frame={frame?.frame} info={frame?.info} chat={focusChat} subText={focusSub} />}
      </div>

      <footer className="statusbar">
        <b>Short Studio</b>
        <span className="dot ok">Video: {system?.encoder?.label || '...'}</span>
        <span>STT: {system?.sttLabel || '...'}</span>
        <span className={system?.geminiReady ? '' : 'warn-text'}>Gemini: {system?.geminiReady ? 'Sẵn sàng' : 'Chưa kết nối'}</span>
        <div className="grow" />
        <StatusJob job={job} />
        <span className="mono">v1.0.0</span>
      </footer>

      {keyOpen && (
        <Modal title="Key bản quyền" onClose={() => setKeyOpen(false)} width={440}
          footer={<><Btn onClick={() => setKeyOpen(false)}>Hủy</Btn><Btn variant="primary" icon="key" onClick={async () => { await saveSettings({ licenseKey: keyInput.trim() }); setKeyOpen(false); toast('Đã lưu key'); }}>Lưu Key</Btn></>}>
          <Field label="Nhập Key bản quyền"><input className="input mono" autoFocus value={keyInput} onChange={(e) => setKeyInput(e.target.value)} placeholder="XXXX-XXXX-XXXX-XXXX" /></Field>
        </Modal>
      )}

      <div className="toasts">
        {toasts.map((t) => <div key={t.id} className={'toast ' + t.kind}>{t.kind === 'err' ? <Icon name="x" /> : <Icon name="check" />}{t.msg}</div>)}
      </div>
    </div>
  );
}
