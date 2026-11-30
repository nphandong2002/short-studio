import { useState } from 'react';
import Icon from '../components/Icon.jsx';
import { Btn, Field } from '../components/ui.jsx';

const DEFAULT_MODELS = [
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (nhanh, khuyên dùng)' },
  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro (chính xác nhất)' },
  { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite (rẻ, siêu nhanh)' },
];

export default function GeminiView({ settings, saveSettings, toast, recheck }) {
  const [text, setText] = useState((settings.geminiKeys || []).join('\n'));
  const [models, setModels] = useState(DEFAULT_MODELS);
  const [testing, setTesting] = useState(false);
  const [show, setShow] = useState(false);
  const keys = text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const save = async () => {
    await saveSettings({ geminiKeys: keys });
    toast(keys.length ? `Đã lưu ${keys.length} API key` : 'Đã xóa API key');
    recheck();
  };
  const test = async () => {
    if (!keys.length) return toast('Nhập ít nhất 1 API key', 'err');
    setTesting(true);
    try {
      await saveSettings({ geminiKeys: keys });
      const list = await window.api.geminiModels(keys[0]);
      if (list.length) setModels(list);
      toast(`Kết nối thành công · ${list.length} model khả dụng`);
      recheck();
    } catch (e) { toast('Key không hợp lệ: ' + e.message, 'err'); }
    setTesting(false);
  };
  return (
    <div className="view narrow">
      <section className="card">
        <div className="card-head">
          <div>
            <h3>Kết nối lõi AI — Google Gemini</h3>
            <p>Gemini đọc lời thoại, chọn highlight, ghép kịch bản viral, chấm điểm và viết tiêu đề hook cho từng clip</p>
          </div>
          <span className={'pill ' + (settings.geminiKeys?.length ? 'ok' : 'warn')}>{settings.geminiKeys?.length ? 'Gemini AI: Sẵn sàng' : 'Chưa kết nối'}</span>
        </div>
        <div className="card-body">
          <Field label={`API Key (mỗi dòng 1 key — tự xoay vòng khi hết hạn mức) · ${keys.length} key`}>
            <textarea className={'input mono' + (show ? '' : ' masked')} rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="AIza..." spellCheck={false} />
          </Field>
          <div className="row gap8" style={{ marginTop: 10 }}>
            <Btn icon="eye" onClick={() => setShow(!show)}>{show ? 'Ẩn key' : 'Hiện key'}</Btn>
            <Btn icon="check" onClick={test} disabled={testing}>{testing ? 'Đang kiểm tra...' : 'Kiểm tra kết nối'}</Btn>
            <Btn icon="key" variant="primary" onClick={save}>Lưu key</Btn>
            <div className="grow" />
            <button className="link-btn" onClick={() => window.api.openExternal('https://aistudio.google.com/app/apikey')}><Icon name="globe" size={13} /> Lấy API key miễn phí tại Google AI Studio</button>
          </div>
          <div className="divider" />
          <Field label="Model Gemini">
            <div className="model-list">
              {models.map((m) => (
                <button key={m.id} className={'model-opt' + (settings.geminiModel === m.id ? ' on' : '')} onClick={() => saveSettings({ geminiModel: m.id })}>
                  <span className="radio" /> <b>{m.label}</b> <span className="mono muted small">{m.id}</span>
                </button>
              ))}
            </div>
          </Field>
          <div className="note">
            <Icon name="sparkles" size={16} />
            <div>
              Không có key? Ứng dụng vẫn chạy được: dùng thuật toán dự phòng chọn đoạn nói nhiều nhất và lấy câu đầu làm tiêu đề.
              Để có kịch bản viral, chấm điểm và tiêu đề hay, hãy kết nối Gemini.
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
