import { useEffect, useState } from 'react';
import Icon from '../components/Icon.jsx';
import { Btn, Toggle, Field, Select } from '../components/ui.jsx';

const PERF = [
  { id: 'light', name: 'Máy nhẹ / Laptop văn phòng', desc: 'Chạy êm, không giật lag khi làm việc khác', threads: 1 },
  { id: 'balanced', name: 'Cân bằng (Khuyên dùng)', desc: 'Nhanh và ổn định cho đa số máy tính', threads: 2 },
  { id: 'power', name: 'Máy khỏe / Có Card đồ họa', desc: 'Xuất nhiều clip cùng lúc tốc độ tối đa', threads: 4 },
];
const MODELS = [
  { id: 'base', name: 'Whisper Base (Nhanh · Nhẹ máy)', size: '~57 MB', desc: '99 ngôn ngữ · Siêu nhẹ, chạy cực nhanh trên cả GPU lẫn CPU' },
  { id: 'small', name: 'Whisper Small (Chuẩn 99 Ngôn Ngữ)', size: '~181 MB', desc: 'Khuyên dùng cho Tiếng Việt, Nhật, Trung, Hàn — chính xác cao, vẫn rất nhanh', rec: true },
  { id: 'large', name: 'Whisper Large-v3 Turbo (Đỉnh cao GPU)', size: '~547 MB', desc: 'Độ chính xác gần như tuyệt đối 99 ngôn ngữ (khuyên dùng cho máy có GPU 4GB+)' },
];

export default function SettingsView({ settings, saveSettings, system, setSystem, toast }) {
  const [checking, setChecking] = useState(false);
  const [dl, setDl] = useState(null); // {model, kind, got, total}
  useEffect(() => window.api.on('stt:progress', setDl), []);
  const [dlDir, setDlDir] = useState('');
  const [ytBusy, setYtBusy] = useState(false);
  useEffect(() => { window.api.downloadDir().then(setDlDir); }, []);
  const updateYt = async () => {
    setYtBusy(true);
    try { toast(await window.api.updateYtdlp()); } catch (e) { toast(e.message, 'err'); }
    setYtBusy(false);
  };
  const check = async () => {
    setChecking(true);
    try { setSystem(await window.api.checkSystem(true)); toast('Đã kiểm tra máy'); } catch (e) { toast(e.message, 'err'); }
    setChecking(false);
  };
  const install = async (id) => {
    setDl({ model: id, kind: 'model', got: 0, total: 0 });
    try { setSystem(await window.api.installStt(id)); toast('Đã tải & kích hoạt model'); }
    catch (e) { toast(e.message, 'err'); }
    setDl(null);
  };
  const use = async (id) => setSystem(await window.api.useStt(id));
  const setPerf = (p) => saveSettings({ perfMode: p.id, cut: { ...settings.cut, threads: p.threads } });
  const stt = system?.stt;
  const encOpts = [{ id: 'auto', name: 'Tự động (ưu tiên GPU)' }, ...(system?.encoders || []).map((e) => ({ id: e, name: e }))];

  return (
    <div className="view narrow">
      <section className="card">
        <div className="card-head">
          <div><h3>Tốc Độ Xử Lý Đa Luồng &amp; Card Đồ Họa</h3><p>Ứng dụng tự động nhận diện Card đồ họa để xuất video nhanh nhất</p></div>
          <Btn icon="refresh" onClick={check} disabled={checking}>{checking ? 'Đang kiểm tra...' : 'Kiểm tra máy'}</Btn>
        </div>
        <div className="card-body">
          <div className="perf-grid">
            {PERF.map((p) => (
              <button key={p.id} className={'perf' + (settings.perfMode === p.id ? ' on' : '')} onClick={() => setPerf(p)}>
                <div className="row between"><b>{p.name}</b>{settings.perfMode === p.id && <span className="pill blue">Đang bật</span>}</div>
                <span>{p.desc}</span>
              </button>
            ))}
          </div>
          <div className="subcard">
            <div className="row between wrap gap8">
              <div className="row gap8"><Icon name="gauge" /> Render Video: <b>{system?.encoder?.label || '...'}</b></div>
              <div className="row gap16 small">
                <span className={system?.ffmpegOk ? 'dot ok' : 'dot err'}>FFmpeg: {system?.ffmpegOk ? 'Sẵn sàng' : 'Thiếu'}</span>
                <span className={stt?.ready ? 'dot ok' : 'dot warn'}>STT 99 ngôn ngữ: {system?.sttLabel || '...'}</span>
                <span className={system?.geminiReady ? 'dot ok' : 'dot warn'}>Gemini AI: {system?.geminiReady ? 'Sẵn sàng' : 'Chưa có key'}</span>
              </div>
            </div>
            <div className="divider" />
            <Toggle checked={settings.gpuStt} onChange={async (v) => { await saveSettings({ gpuStt: v }); check(); }}
              label="Tự động dùng GPU tăng tốc đồng bộ lời thoại (NVIDIA CUDA — tự lùi CPU nếu không có card)" />
            <div className="sys-grid">
              <div><span className="muted">CPU</span><b>{system?.cpuName} · {system?.cpuThreads} luồng · {system?.ramGB} GB RAM</b></div>
              <div><span className="muted">Card đồ họa</span><b>{system?.gpus?.map((g) => g.name).join(', ') || 'Không phát hiện'}</b></div>
              <div><span className="muted">Bộ mã hóa khả dụng</span><b className="mono">{system?.encoders?.join(', ') || '...'}</b></div>
              <div><span className="muted">Bộ mã hóa video</span>
                <Select value={settings.encoderOverride || 'auto'} onChange={async (v) => { await saveSettings({ encoderOverride: v }); check(); }} options={encOpts} className="sm" />
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <div><h3>Bộ Model Nhận Diện Lời Thoại (99 Ngôn Ngữ)</h3><p>Chọn model nhẹ chạy siêu nhanh hoặc tải Small / Large-v3 Turbo để chuẩn chính tả Tiếng Việt, Nhật, Trung, Hàn...</p></div>
        </div>
        <div className="card-body">
          {MODELS.map((m) => {
            const have = stt?.models?.[m.id];
            const active = stt?.active === m.id && have;
            const loading = dl?.model === m.id;
            return (
              <div key={m.id} className={'model-row' + (active ? ' on' : '')}>
                <div className="grow">
                  <div className="row gap8 wrap">
                    <b>{m.name}</b><span className="pill">{m.size}</span>
                    {active && <span className="pill ok">Đang dùng</span>}
                    {m.rec && !active && <span className="pill blue">Khuyên dùng</span>}
                  </div>
                  <span className="muted">{m.desc}</span>
                  {loading && (
                    <div className="dl">
                      <span className="small muted">{dl.kind === 'engine' ? 'Đang tải lõi whisper.cpp' : 'Đang tải model'} {dl.total ? `${(dl.got / 1048576).toFixed(0)}/${(dl.total / 1048576).toFixed(0)} MB` : '...'}</span>
                      <span className="bar"><i style={{ width: dl.total ? `${(dl.got / dl.total) * 100}%` : '5%' }} /></span>
                    </div>
                  )}
                </div>
                {active ? <span className="ok-text"><Icon name="checkCircle" /> Đang hoạt động</span>
                  : have ? <Btn onClick={() => use(m.id)}>Dùng model này</Btn>
                    : <Btn variant="primary" icon="download" onClick={() => install(m.id)} disabled={!!dl}>{loading ? 'Đang tải...' : 'Tải & Dùng'}</Btn>}
              </div>
            );
          })}
          <details className="adv">
            <summary>Nâng cao: dùng whisper-cli.exe tự build (Vulkan / AMD / Intel)</summary>
            <Field label="Đường dẫn whisper-cli.exe (để trống = dùng bản tải tự động)">
              <div className="row gap8">
                <input className="input grow mono" value={settings.whisperCustomPath || ''} onChange={(e) => saveSettings({ whisperCustomPath: e.target.value })} placeholder="C:\whisper\whisper-cli.exe" />
                <Btn onClick={check}>Áp dụng</Btn>
              </div>
            </Field>
          </details>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <div><h3>Tải Video Từ Link (YouTube / TikTok / Facebook...)</h3><p>Dùng yt-dlp (tự cài lần đầu). Nếu link bị lỗi do nền tảng thay đổi, bấm Cập nhật yt-dlp.</p></div>
          <Btn icon="refresh" onClick={updateYt} disabled={ytBusy}>{ytBusy ? 'Đang cập nhật...' : 'Cập nhật yt-dlp'}</Btn>
        </div>
        <div className="card-body">
          <Field label="Thư mục lưu video tải về">
            <div className="row gap8">
              <input className="input grow" readOnly value={dlDir} onClick={() => window.api.openPath(dlDir)} title="Bấm để mở thư mục" />
              <Btn onClick={async () => { const d = await window.api.pickDir(dlDir); if (d) { await saveSettings({ downloadDir: d }); setDlDir(d); } }}>Đổi</Btn>
            </div>
          </Field>
          <div className="grid2" style={{ marginTop: 14 }}>
            <Field label="Lấy cookie từ trình duyệt (khi YouTube đòi xác minh chống bot / video giới hạn tuổi)">
              <Select value={settings.ytCookies || ''} onChange={(v) => saveSettings({ ytCookies: v })} options={[
                { id: '', name: 'Không dùng' }, { id: 'firefox', name: 'Firefox (ổn định nhất)' }, { id: 'edge', name: 'Microsoft Edge (cần đóng trình duyệt)' },
                { id: 'chrome', name: 'Google Chrome (cần đóng trình duyệt)' }, { id: 'brave', name: 'Brave' }, { id: 'opera', name: 'Opera' },
              ]} />
            </Field>
            <Field label="Hoặc file cookies.txt (xuất từ tiện ích trình duyệt)">
              <div className="row gap8">
                <input className="input grow mono" readOnly value={settings.ytCookiesFile || ''} placeholder="Chưa chọn" />
                <Btn onClick={async () => { const f = await window.api.pickFile('text'); if (f) saveSettings({ ytCookiesFile: f }); }}>Chọn</Btn>
                {settings.ytCookiesFile && <Btn icon="x" onClick={() => saveSettings({ ytCookiesFile: '' })} />}
              </div>
            </Field>
          </div>
          <p className="muted small" style={{ marginBottom: 0 }}>Cookie chỉ được yt-dlp đọc trên máy này để YouTube nhận ra tài khoản của bạn, không gửi đi đâu khác. Chỉ tải video của bạn hoặc video bạn có quyền sử dụng — điều khoản của YouTube không cho phép tải nội dung khi không có nút tải chính thức.</p>
        </div>
      </section>
    </div>
  );
}
