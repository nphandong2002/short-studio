import { useState } from 'react';
import Icon from '../components/Icon.jsx';
import LinkInput from '../components/LinkInput.jsx';
import ManualEditor from '../components/ManualEditor.jsx';
import { CamPicker } from '../components/Preview.jsx';
import { JobSummary, VideoProgress } from '../components/JobProgress.jsx';
import { Select, Field, Toggle, Slider, ColorBtn, Btn, Modal } from '../components/ui.jsx';
import {
  TEMPLATES, TEMPLATE_CATS, FRAME_MODES, SUB_STYLES, FONTS, CUT_MODES, LENGTHS, COUNTS, LANGS, THREADS,
  applyTemplate, mergeDesign, DEFAULT_DESIGN,
} from '../lib/design.js';

const TABS = [
  { id: 'tpl', name: 'Kho mẫu' }, { id: 'frame', name: 'Khung hình' }, { id: 'title', name: 'Tiêu đề' },
  { id: 'sub', name: 'Phụ đề' }, { id: 'chat', name: 'Khung chat' }, { id: 'audio', name: 'Âm thanh' }, { id: 'logo', name: 'Logo' },
];

function TplIcon({ tpl }) {
  const s = tpl.o?.sub || {};
  const t = tpl.o?.title || {};
  const full = tpl.frame === 'full';
  return (
    <div className={'tpl-icon ' + tpl.frame}>
      {t.show !== false && <i className="ti-title" style={{ background: t.boxColor || (t.box === false ? 'transparent' : '#fff'), borderColor: t.color || '#fff' }} />}
      {!full && <i className="ti-video" />}
      <i className="ti-sub"><b style={{ background: '#fff' }} /><b style={{ background: s.accent || '#FFD400' }} /></i>
    </div>
  );
}

const MODE_DESC = {
  blur: 'Video gốc ở giữa, nền là chính video làm mờ',
  full: 'Lấp đầy màn hình dọc · zoom + kéo để cận mặt (Short podcast)',
  black: 'Video ở giữa trên nền màu trơn',
  game: 'Webcam streamer + màn hình game (chia đôi hoặc khung nổi)',
};

export default function CreateView({ settings, saveSettings, design, setDesign, files, setFiles, linkMeta, setLinkMeta, job, toast, frame, onFocus }) {
  const [camOpen, setCamOpen] = useState(false);
  const editMode = settings.editMode || 'manual';
  const [tab, setTab] = useState('tpl');
  const [cat, setCat] = useState('all');
  const [frameFilter, setFrameFilter] = useState('all');
  const [q, setQ] = useState('');
  const [saveOpen, setSaveOpen] = useState(false);
  const [tplName, setTplName] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const cut = settings.cut;
  const running = job?.running;
  const setCut = (p) => saveSettings({ cut: { ...cut, ...p } });
  const set = (part, patch) => setDesign((d) => ({ ...d, [part]: { ...d[part], ...patch } }));
  const T = design.title, S = design.sub, L = design.layout, A = design.audio, G = design.logo, C = design.chat;

  const addFiles = async (list) => {
    const ok = await window.api.filterVideos(list);
    setFiles((cur) => [...cur, ...ok.filter((f) => !cur.includes(f))]);
    if (list.length && !ok.length) toast('Không có file video hợp lệ', 'err');
  };
  const addRemote = (entries) => {
    setLinkMeta((m) => ({ ...m, ...Object.fromEntries(entries.map((e) => [e.url, e])) }));
    setFiles((cur) => [...cur, ...entries.map((e) => e.url).filter((u) => !cur.includes(u))]);
  };
  const pickVideos = async () => addFiles(await window.api.pickVideos());
  const pickFolder = async () => addFiles(await window.api.pickFolderVideos());
  const onDrop = (e) => {
    e.preventDefault(); setDragOver(false);
    addFiles([...e.dataTransfer.files].map((f) => window.api.pathForFile(f)));
  };
  const changeOut = async () => {
    const d = await window.api.pickDir(settings.outputDir);
    if (d) saveSettings({ outputDir: d });
  };
  const start = async () => {
    if (running) return window.api.cancelJob();
    if (!files.length) return toast('Hãy chọn ít nhất 1 video', 'err');
    try {
      await window.api.startJob({ files, cut, design, outputDir: settings.outputDir, titles: Object.fromEntries(files.filter((f) => linkMeta[f]).map((f) => [f, linkMeta[f].title])) });
    } catch (e) { toast(e.message, 'err'); }
  };

  const userTpls = (settings.userTemplates || []).map((u) => ({ ...u, cat: 'mine', user: true }));
  const allTpls = [...TEMPLATES, ...userTpls];
  const shownTpls = allTpls.filter((t) =>
    (cat === 'all' || t.cat === cat) && (frameFilter === 'all' || t.frame === frameFilter) &&
    (!q || (t.name + ' ' + t.desc).toLowerCase().includes(q.toLowerCase())));
  const applyTpl = (t) => {
    if (t.user) setDesign((d) => { const nd = mergeDesign(t.design); nd.title.text = d.title.text; return nd; });
    else setDesign((d) => applyTemplate(d, t));
    saveSettings({ templateId: t.id });
  };
  const saveTpl = () => {
    if (!tplName.trim()) return;
    const id = 'u' + Date.now();
    saveSettings({ userTemplates: [...(settings.userTemplates || []), { id, name: tplName.trim(), desc: 'Mẫu của tôi · ' + (FRAME_MODES.find((f) => f.id === L.mode)?.name || ''), frame: L.mode, design }], templateId: id });
    setSaveOpen(false); setTplName(''); toast('Đã lưu mẫu');
  };
  const delTpl = (id) => saveSettings({ userTemplates: settings.userTemplates.filter((u) => u.id !== id) });

  return (
    <div className="view">
      {/* -------- Section 1 -------- */}
      <section className="card">
        <div className="card-head">
          <div>
            <h3>1. Video nguồn</h3>
            <p>Dán link YouTube / TikTok để tải video (kèm phụ đề + chat replay), hoặc chọn video dài có sẵn trên máy</p>
          </div>
          <div className="row gap8">
            <Btn icon="plus" onClick={pickVideos} disabled={running}>Chọn video</Btn>
            <Btn icon="folder" onClick={pickFolder} disabled={running}>Chọn thư mục</Btn>
          </div>
        </div>
        <div className="card-body">
          <LinkInput settings={settings} saveSettings={saveSettings} onFiles={addFiles} onRemote={addRemote} disabled={running} toast={toast} />
          {!files.length ? (
            <div className={'dropzone' + (dragOver ? ' over' : '')} onClick={pickVideos}
              onDragOver={(e) => { e.preventDefault(); setDragOver(true); }} onDragLeave={() => setDragOver(false)} onDrop={onDrop}>
              <Icon name="fileVideo" size={26} />
              <div>
                <b>Bấm hoặc kéo thả để chọn 1 hoặc nhiều video dài (MP4, MKV, MOV, AVI)</b>
                <span>Hỗ trợ 99 ngôn ngữ · Tự tăng tốc GPU (tự lùi CPU nếu không có card)</span>
              </div>
            </div>
          ) : (
            <div onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
              {job?.videos?.length > 0 && job.videos.some((x) => files.includes(x.file)) && <JobSummary job={job} />}
              <div className="file-list">
                {files.map((f, i) => {
                  const v = job?.videos?.find((x) => x.file === f);
                  return (
                    <div key={f} className="file-item">
                    <div className="file-row">
                      <span className="muted mono">{i + 1}.</span>
                      <Icon name={/^https?:/.test(f) ? 'link' : 'fileVideo'} size={15} />
                      <span className="file-name" title={f}>{/^https?:/.test(f) ? (v?.name && v.name !== f ? v.name : linkMeta[f]?.title || f) : f.split(/[\\/]/).pop()}</span>
                      {/^https?:/.test(f) && <span className="url-pill" title="Phân tích từ link — chỉ tải đoạn được chọn">LINK{linkMeta[f]?.duration ? ' · ' + Math.round(linkMeta[f].duration / 60) + ' phút' : ''}</span>}
                      {v && <span className={'file-stage ' + (v.error ? 'err' : v.stage === 'Hoàn tất' ? 'ok' : '')}>{v.error ? (v.stage === 'Đã hủy' ? 'Đã hủy' : 'Lỗi') : v.stage}</span>}
                      {!running && <button className="icon-btn sm" onClick={() => setFiles(files.filter((x) => x !== f))}><Icon name="x" size={14} /></button>}
                    </div>
                    {v && v.stage !== 'Chờ' && <VideoProgress v={v} />}
                    </div>
                  );
                })}
              </div>
              <div className="row between muted small" style={{ marginTop: 8 }}>
                <span>Sẵn sàng xử lý {files.length} video</span>
                {!running && <button className="link-btn" onClick={() => setFiles([])}>Xóa danh sách</button>}
              </div>
            </div>
          )}

        </div>
      </section>

      {/* -------- Section 2 -------- */}
      <section className="card">
        <div className="card-head">
          <div>
            <h3>2. Cắt video</h3>
            <p>{editMode === 'manual' ? 'Tự chọn đoạn trên timeline — chỗ chat sôi động được tô cam/đỏ' : 'AI đọc lời thoại + chat replay rồi tự chọn các đoạn hay nhất (chạy hàng loạt)'}</p>
          </div>
          <div className="seg">
            <button className={editMode === 'manual' ? 'on' : ''} onClick={() => saveSettings({ editMode: 'manual' })}>Tự chỉnh</button>
            <button className={editMode === 'ai' ? 'on' : ''} onClick={() => saveSettings({ editMode: 'ai' })}>AI tự cắt</button>
          </div>
        </div>
        <div className="card-body">
          <Field label="Thư mục lưu kết quả (.mp4)">
            <div className="row gap8">
              <input className="input grow" value={settings.outputDir} readOnly onClick={() => window.api.openPath(settings.outputDir)} title="Bấm để mở thư mục" />
              <Btn onClick={changeOut} disabled={running}>Đổi</Btn>
            </div>
          </Field>
          <div className="divider" />
          {editMode === 'manual' ? (
            <ManualEditor files={files} settings={settings} design={design} job={job} toast={toast} onFocus={onFocus} />
          ) : (
            <>
              <div className="grid5">
                <Field label="Kiểu cắt AI"><Select value={cut.mode} onChange={(v) => setCut({ mode: v })} options={CUT_MODES} /></Field>
                <Field label="Độ dài clip"><Select value={cut.length} onChange={(v) => setCut({ length: v })} options={LENGTHS} /></Field>
                <Field label="Số clip / video"><Select value={cut.count} onChange={(v) => setCut({ count: v })} options={COUNTS} /></Field>
                <Field label="Ngôn ngữ tiêu đề"><Select value={cut.titleLang} onChange={(v) => setCut({ titleLang: v })} options={LANGS} /></Field>
                <Field label="Luồng chạy"><Select value={cut.threads} onChange={(v) => setCut({ threads: Number(v) })} options={THREADS} /></Field>
              </div>
              <div className="row between gap16" style={{ marginTop: 16 }}>
                <span className="muted small">Video có phụ đề tải kèm sẽ bỏ qua bước nhận diện lời thoại · có chat replay thì AI ưu tiên đoạn chat bùng nổ</span>
                <Btn icon={running ? 'stop' : 'play'} variant={running ? 'danger' : 'primary'} className="start-btn" onClick={start} disabled={!running && !files.length}>
                  {running ? 'Dừng xử lý' : `AI tạo Short (${files.length} video)`}
                </Btn>
              </div>
            </>
          )}
        </div>
      </section>

      {/* -------- Section 3 -------- */}
      <section className="card">
        <div className="card-head">
          <h3>3. Giao diện 9:16 &amp; Mẫu Viral</h3>
          <div className="seg">
            {TABS.map((t) => (
              <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)}>
                {t.id === 'tpl' ? `Kho mẫu (${allTpls.length})` : t.name}
              </button>
            ))}
          </div>
        </div>
        <div className="card-body">
          {tab === 'tpl' && (
            <>
              <div className="row between wrap gap8">
                <div className="chips">
                  {TEMPLATE_CATS.filter((c) => c.id !== 'mine' || userTpls.length).map((c) => (
                    <button key={c.id} className={cat === c.id ? 'on' : ''} onClick={() => setCat(c.id)}>{c.name}</button>
                  ))}
                </div>
                <div className="row gap8">
                  <Select value={frameFilter} onChange={setFrameFilter} options={[{ id: 'all', name: 'Mọi khung' }, ...FRAME_MODES]} className="sm" />
                  <div className="search"><Icon name="search" size={14} /><input placeholder="Tìm mẫu..." value={q} onChange={(e) => setQ(e.target.value)} /></div>
                  <Btn icon="bookmark" onClick={() => setSaveOpen(true)}>Lưu mẫu</Btn>
                </div>
              </div>
              <div className="tpl-grid">
                {shownTpls.map((t) => (
                  <button key={t.id} className={'tpl' + (settings.templateId === t.id ? ' on' : '')} onClick={() => applyTpl(t)}>
                    <TplIcon tpl={t.user ? { frame: t.frame, o: t.design } : t} />
                    <div className="tpl-text">
                      <b>{t.name}</b>
                      <span>{t.desc}</span>
                    </div>
                    {settings.templateId === t.id && <Icon name="checkCircle" size={16} className="tpl-check" />}
                    {t.user && <span className="tpl-del" onClick={(e) => { e.stopPropagation(); delTpl(t.id); }}><Icon name="trash" size={13} /></span>}
                  </button>
                ))}
                {!shownTpls.length && <div className="muted">Không có mẫu phù hợp.</div>}
              </div>
            </>
          )}

          {tab === 'frame' && (
            <>
              <div className="mode-cards">
                {FRAME_MODES.map((m) => (
                  <button key={m.id} className={'mode-card' + (L.mode === m.id ? ' on' : '')} onClick={() => set('layout', { mode: m.id })}>
                    <div className={'tpl-icon big ' + m.id}>{m.id !== 'full' && <i className="ti-video" />}</div>
                    <b>{m.name}</b>
                    <span>{MODE_DESC[m.id]}</span>
                  </button>
                ))}
              </div>
              <div className="grid3" style={{ marginTop: 16 }}>
                {(L.mode === 'blur' || L.mode === 'black') && <Slider label="Vị trí video Y" value={L.videoY} min={5} max={95} unit="%" onChange={(v) => set('layout', { videoY: v })} />}
                {(L.mode === 'blur' || L.mode === 'black') && <Slider label="Độ rộng video" value={L.videoScale} min={50} max={200} unit="%" onChange={(v) => set('layout', { videoScale: v })} />}
                {(L.mode === 'full' || L.mode === 'game') && <Slider label={L.mode === 'game' ? 'Vị trí màn hình game X' : 'Vị trí khung X'} value={L.cropX} min={0} max={100} unit="%" onChange={(v) => set('layout', { cropX: v })} />}
                {L.mode === 'full' && <Slider label="Vị trí khung Y" value={L.cropY ?? 50} min={0} max={100} unit="%" onChange={(v) => set('layout', { cropY: v })} />}
                {L.mode !== 'game' && <Slider label={L.mode === 'full' ? 'Zoom (cận mặt podcast)' : 'Zoom vào giữa'} value={L.zoom} min={100} max={L.mode === 'full' ? 400 : 200} unit="%" onChange={(v) => set('layout', { zoom: v })} />}
                {L.mode === 'blur' && <Slider label="Độ mờ nền" value={L.blur} min={2} max={60} onChange={(v) => set('layout', { blur: v })} />}
                {L.mode === 'blur' && <Slider label="Làm tối nền" value={L.dim} min={0} max={90} unit="%" onChange={(v) => set('layout', { dim: v })} />}
                {L.mode === 'black' && <div><div className="slider-label">Màu nền</div><ColorBtn label="Màu nền" value={L.bgColor} onChange={(v) => set('layout', { bgColor: v })} /></div>}
              </div>
              {L.mode === 'game' && (
                <div className="subcard">
                  <div className="row between wrap gap8">
                    <div className="seg">
                      <button className={L.camLayout !== 'pip' ? 'on' : ''} onClick={() => set('layout', { camLayout: 'split' })}>Chia đôi: camera + game</button>
                      <button className={L.camLayout === 'pip' ? 'on' : ''} onClick={() => set('layout', { camLayout: 'pip' })}>Game full + khung camera nổi</button>
                    </div>
                    <Btn icon="image" variant="primary" onClick={() => setCamOpen(true)}>Chọn vùng camera trên video</Btn>
                  </div>
                  {L.camLayout !== 'pip' ? (
                    <div className="grid3" style={{ marginTop: 14 }}>
                      <Slider label="Chiều cao camera" value={L.camSplit} min={15} max={70} unit="%" onChange={(v) => set('layout', { camSplit: v })} />
                      <div><div className="slider-label">Camera nằm</div>
                        <div className="seg sm"><button className={L.camPos !== 'bottom' ? 'on' : ''} onClick={() => set('layout', { camPos: 'top' })}>Trên</button><button className={L.camPos === 'bottom' ? 'on' : ''} onClick={() => set('layout', { camPos: 'bottom' })}>Dưới</button></div>
                      </div>
                    </div>
                  ) : (
                    <div className="row gap16 wrap align-end" style={{ marginTop: 14 }}>
                      <div style={{ width: 180 }}><Slider label="Kích thước camera" value={L.pipW} min={15} max={100} unit="%" onChange={(v) => set('layout', { pipW: v })} /></div>
                      <div style={{ width: 160 }}><Slider label="Vị trí X" value={L.pipX} min={5} max={95} step={0.5} unit="%" onChange={(v) => set('layout', { pipX: v })} /></div>
                      <div style={{ width: 160 }}><Slider label="Vị trí Y" value={L.pipY} min={3} max={97} step={0.5} unit="%" onChange={(v) => set('layout', { pipY: v })} /></div>
                      <div><div className="slider-label">Hình dạng</div>
                        <div className="seg sm"><button className={L.camShape !== 'circle' ? 'on' : ''} onClick={() => set('layout', { camShape: 'rect' })}>Chữ nhật</button><button className={L.camShape === 'circle' ? 'on' : ''} onClick={() => set('layout', { camShape: 'circle' })}>Tròn</button></div>
                      </div>
                      <Toggle checked={L.camBorder} onChange={(v) => set('layout', { camBorder: v })} label="Viền" />
                      {L.camBorder && <ColorBtn label="Màu viền" value={L.camBorderColor} onChange={(v) => set('layout', { camBorderColor: v })} />}
                    </div>
                  )}
                  <p className="muted small" style={{ marginBottom: 0 }}>Vùng camera: {Math.round(L.cam.w * 100)}% × {Math.round(L.cam.h * 100)}% khung gốc, tại ({Math.round(L.cam.x * 100)}%, {Math.round(L.cam.y * 100)}%). Có thể kéo trực tiếp trong khung xem trước.</p>
                </div>
              )}
            </>
          )}

          {tab === 'title' && (
            <>
              <div className="row between">
                <div className="row gap16 wrap">
                  <Toggle checked={T.show} onChange={(v) => set('title', { show: v })} label="Hiện tiêu đề" />
                  <Toggle checked={T.aiWrite} onChange={(v) => set('title', { aiWrite: v })} label="AI tự viết tiêu đề từng clip" />
                  <Toggle checked={T.upper} onChange={(v) => set('title', { upper: v })} label="IN HOA" />
                  <Toggle checked={T.bold} onChange={(v) => set('title', { bold: v })} label="Chữ đậm" />
                </div>
                <button className="link-btn" onClick={() => set('title', { ...DEFAULT_DESIGN.title, text: T.text })}><Icon name="rotate" size={13} /> Đặt lại</button>
              </div>
              <div className="grid2" style={{ marginTop: 16 }}>
                <Field label="Nội dung tiêu đề (xem trước / mặc định)"><input className="input" value={T.text} onChange={(e) => set('title', { text: e.target.value })} /></Field>
                <Field label="Font chữ (Chuẩn tiếng Việt)"><Select value={T.font} onChange={(v) => set('title', { font: v })} options={FONTS.map((f) => ({ id: f, name: f }))} /></Field>
              </div>
              <div className="row gap16 wrap align-end" style={{ marginTop: 14 }}>
                <div style={{ width: 200 }}><Slider label="Cỡ chữ" value={T.size} min={20} max={120} onChange={(v) => set('title', { size: v })} /></div>
                <ColorBtn label="Màu chữ" value={T.color} onChange={(v) => set('title', { color: v })} />
                <Toggle checked={T.outline} onChange={(v) => set('title', { outline: v })} label="Viền chữ" />
                <ColorBtn label="Màu viền" value={T.outlineColor} onChange={(v) => set('title', { outlineColor: v })} />
                <div style={{ width: 140 }}><Slider label="Độ dày" value={T.outlineWidth} min={1} max={10} onChange={(v) => set('title', { outlineWidth: v })} /></div>
              </div>
              <div className="subcard">
                <div className="row between"><b>Kích thước &amp; Tỉ lệ (Scale kiểu CapCut)</b></div>
                <div className="grid4">
                  <Slider label="Chiều rộng khung" value={T.width} min={20} max={100} unit="%" onChange={(v) => set('title', { width: v })} />
                  <Slider label="Tỉ lệ Scale" value={T.scale} min={30} max={300} unit="%" onChange={(v) => set('title', { scale: v })} />
                  <Slider label="Vị trí X" value={T.x} min={5} max={95} step={0.5} unit="%" onChange={(v) => set('title', { x: v })} />
                  <Slider label="Vị trí Y" value={T.y} min={0} max={95} step={0.5} unit="%" onChange={(v) => set('title', { y: v })} />
                </div>
              </div>
              <div className="subcard row gap16 wrap align-end">
                <Toggle checked={T.box} onChange={(v) => set('title', { box: v })} label="Nền hộp tiêu đề" />
                {T.box && <>
                  <ColorBtn label="Màu hộp" value={T.boxColor} onChange={(v) => set('title', { boxColor: v })} />
                  <div style={{ width: 160 }}><Slider label="Độ đục" value={T.boxOpacity} min={10} max={100} unit="%" onChange={(v) => set('title', { boxOpacity: v })} /></div>
                  <div style={{ width: 160 }}><Slider label="Bo góc" value={T.radius} min={0} max={60} onChange={(v) => set('title', { radius: v })} /></div>
                </>}
              </div>
            </>
          )}

          {tab === 'sub' && (
            <>
              <div className="row gap16">
                <Toggle checked={S.show} onChange={(v) => set('sub', { show: v })} label="Hiện phụ đề tự động" />
                <Toggle checked={S.upper} onChange={(v) => set('sub', { upper: v })} label="IN HOA" />
              </div>
              <div className="style-grid">
                {SUB_STYLES.map((s) => (
                  <button key={s.id} className={S.style === s.id ? 'on' : ''} onClick={() => set('sub', { style: s.id })}>{s.name}</button>
                ))}
              </div>
              <div className="grid3" style={{ marginTop: 14 }}>
                <Field label="Font chữ (Chuẩn tiếng Việt)"><Select value={S.font} onChange={(v) => set('sub', { font: v })} options={FONTS.map((f) => ({ id: f, name: f }))} /></Field>
                <Slider label="Cỡ chữ" value={S.size} min={24} max={120} onChange={(v) => set('sub', { size: v })} />
                <Slider label="Số chữ / dòng" value={S.wordsPerLine} min={1} max={8} onChange={(v) => set('sub', { wordsPerLine: v })} />
              </div>
              <div className="row gap8 wrap align-end" style={{ marginTop: 12 }}>
                <ColorBtn label="Chữ" value={S.color} onChange={(v) => set('sub', { color: v })} />
                <ColorBtn label="Màu nhấn" value={S.accent} onChange={(v) => set('sub', { accent: v })} />
                <ColorBtn label="Viền" value={S.outline} onChange={(v) => set('sub', { outline: v })} />
                <div style={{ width: 170, marginLeft: 12 }}><Slider label="Độ dày viền" value={S.outlineWidth} min={0} max={12} onChange={(v) => set('sub', { outlineWidth: v })} /></div>
                <div style={{ width: 170 }}><Slider label="Vị trí Y" value={S.y} min={5} max={95} step={0.5} unit="%" onChange={(v) => set('sub', { y: v })} /></div>
              </div>
            </>
          )}

          {tab === 'chat' && (
            <>
              <div className="row between wrap gap8">
                <Toggle checked={C.show} onChange={(v) => set('chat', { show: v })} label="Hiện khung chat replay trên short" />
                <span className="muted small">Chỉ hiện ở video có chat replay · khung xem trước dùng chat thật tại vị trí đang xem</span>
              </div>
              <div className="grid4" style={{ marginTop: 14 }}>
                <Slider label="Vị trí X" value={C.x} min={0} max={80} step={0.5} unit="%" onChange={(v) => set('chat', { x: v })} />
                <Slider label="Vị trí Y" value={C.y} min={0} max={95} step={0.5} unit="%" onChange={(v) => set('chat', { y: v })} />
                <Slider label="Chiều rộng" value={C.w} min={20} max={100} unit="%" onChange={(v) => set('chat', { w: v })} />
                <Slider label="Chiều cao" value={C.h} min={5} max={60} unit="%" onChange={(v) => set('chat', { h: v })} />
              </div>
              <div className="grid3" style={{ marginTop: 14 }}>
                <Field label="Font chữ"><Select value={C.font} onChange={(v) => set('chat', { font: v })} options={FONTS.map((f) => ({ id: f, name: f }))} /></Field>
                <Slider label="Cỡ chữ" value={C.size} min={20} max={60} onChange={(v) => set('chat', { size: v })} />
                <div className="row gap8 align-end">
                  <ColorBtn label="Chữ" value={C.color} onChange={(v) => set('chat', { color: v })} />
                  <ColorBtn label="Tên người chat" value={C.nameColor} onChange={(v) => set('chat', { nameColor: v })} />
                </div>
              </div>
              <div className="subcard row gap16 wrap align-end">
                <b style={{ alignSelf: 'center' }}>Nền khung chat</b>
                <div className="chips">
                  {[['#000000', 45, 'Đen mờ'], ['#000000', 0, 'Không nền'], ['#FFFFFF', 80, 'Trắng'], ['#1E1B4B', 75, 'Tím than'], ['#7F1D1D', 70, 'Đỏ đô']].map(([bg, op, name]) => (
                    <button key={name} className={C.bg === bg && C.bgOpacity === op ? 'on' : ''}
                      onClick={() => set('chat', { bg, bgOpacity: op, ...(bg === '#FFFFFF' ? { color: '#111111', nameColor: '#2563EB', outline: false } : { color: '#FFFFFF', nameColor: C.nameColor === '#2563EB' ? '#FFD400' : C.nameColor, outline: op === 0 }) })}>{name}</button>
                  ))}
                </div>
                <ColorBtn label="Màu nền" value={C.bg} onChange={(v) => set('chat', { bg: v })} />
                <div style={{ width: 160 }}><Slider label="Độ đục" value={C.bgOpacity} min={0} max={100} unit="%" onChange={(v) => set('chat', { bgOpacity: v })} /></div>
                <div style={{ width: 160 }}><Slider label="Bo góc" value={C.radius} min={0} max={60} onChange={(v) => set('chat', { radius: v })} /></div>
                <Toggle checked={C.outline} onChange={(v) => set('chat', { outline: v })} label="Viền chữ" />
              </div>
            </>
          )}

          {tab === 'audio' && (
            <>
              <div className="grid3">
                <Slider label="Âm lượng video gốc" value={A.volume} min={0} max={200} unit="%" onChange={(v) => set('audio', { volume: v })} />
                <div className="row gap16 align-end">
                  <Toggle checked={A.fadeIn} onChange={(v) => set('audio', { fadeIn: v })} label="Fade in" />
                  <Toggle checked={A.fadeOut} onChange={(v) => set('audio', { fadeOut: v })} label="Fade out" />
                </div>
              </div>
              <div className="subcard">
                <b>Nhạc nền (lặp lại theo độ dài clip)</b>
                <div className="row gap8" style={{ marginTop: 10 }}>
                  <input className="input grow" readOnly value={A.bgm || 'Chưa chọn nhạc nền'} />
                  <Btn icon="music" onClick={async () => { const f = await window.api.pickFile('audio'); if (f) set('audio', { bgm: f }); }}>Chọn nhạc</Btn>
                  {A.bgm && <Btn icon="x" onClick={() => set('audio', { bgm: '' })}>Bỏ</Btn>}
                </div>
                <div style={{ width: 300, marginTop: 12 }}><Slider label="Âm lượng nhạc nền" value={A.bgmVolume} min={0} max={100} unit="%" onChange={(v) => set('audio', { bgmVolume: v })} /></div>
              </div>
            </>
          )}

          {tab === 'logo' && (
            <>
              <div className="row gap8">
                <Toggle checked={G.show} onChange={(v) => set('logo', { show: v })} label="Hiện logo kênh" />
              </div>
              <div className="row gap8" style={{ marginTop: 12 }}>
                <input className="input grow" readOnly value={G.path || 'Chưa chọn logo (PNG nền trong suốt là đẹp nhất)'} />
                <Btn icon="image" onClick={async () => { const f = await window.api.pickFile('image'); if (f) set('logo', { path: f, show: true }); }}>Chọn logo</Btn>
                {G.path && <Btn icon="x" onClick={() => set('logo', { path: '' })}>Bỏ</Btn>}
              </div>
              <div className="grid4" style={{ marginTop: 14 }}>
                <Slider label="Kích thước" value={G.size} min={4} max={60} unit="%" onChange={(v) => set('logo', { size: v })} />
                <Slider label="Độ đục" value={G.opacity} min={10} max={100} unit="%" onChange={(v) => set('logo', { opacity: v })} />
                <Slider label="Vị trí X" value={G.x} min={0} max={100} step={0.5} unit="%" onChange={(v) => set('logo', { x: v })} />
                <Slider label="Vị trí Y" value={G.y} min={0} max={100} step={0.5} unit="%" onChange={(v) => set('logo', { y: v })} />
              </div>
            </>
          )}
        </div>
      </section>

      {camOpen && <CamPicker frame={frame?.frame} info={frame?.info} layout={L} onClose={() => setCamOpen(false)} onSave={(p) => { set('layout', p); setCamOpen(false); }} />}
      {saveOpen && (
        <Modal title="Lưu mẫu giao diện" onClose={() => setSaveOpen(false)} width={420}
          footer={<><Btn onClick={() => setSaveOpen(false)}>Hủy</Btn><Btn variant="primary" icon="bookmark" onClick={saveTpl}>Lưu</Btn></>}>
          <Field label="Tên mẫu"><input className="input" autoFocus value={tplName} onChange={(e) => setTplName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && saveTpl()} placeholder="VD: Kênh review phim" /></Field>
        </Modal>
      )}
    </div>
  );
}
