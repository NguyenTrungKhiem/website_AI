import React, { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAction, AssetPicker, FLOW_IMAGE_MODEL_OPTIONS, supportsFlowImageQuality } from '../components.jsx';

// Ô nhập gắn với 1 đường dẫn trong settings, vd. "youtube.clientId"
function Field({ s, set, path, label, type = 'text', hint, options }) {
  const keys = path.split('.');
  const value = keys.reduce((o, k) => o?.[k], s) ?? '';
  const onChange = (e) => {
    const v = type === 'number' ? Number(e.target.value) : e.target.value;
    set((prev) => {
      const next = structuredClone(prev);
      keys.slice(0, -1).reduce((o, k) => o[k], next)[keys.at(-1)] = v;
      return next;
    });
  };
  return (
    <label>
      {label}
      {options ? (
        <select value={value} onChange={onChange}>
          {options.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      ) : (
        <input type={type} value={value} onChange={onChange} autoComplete="off" />
      )}
      {hint && <small className="muted">{hint}</small>}
    </label>
  );
}

function MuseWebPanel({ s, set }) {
  const [status, setStatus] = useState(null);
  const [copied, setCopied] = useState(false);
  const refresh = () => api.museWebStatus().then(setStatus).catch(() => {});
  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 4000);
    return () => clearInterval(t);
  }, []);

  const extPath = status?.extensionPath || 'extensions/chatgpt-helper';
  const lastSeenSec = status?.lastSeenAt ? Math.max(0, Math.round((Date.now() - status.lastSeenAt) / 1000)) : null;

  const copyExtPath = async () => {
    try {
      await navigator.clipboard?.writeText(extPath);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {}
  };

  return (
    <div className="card stack">
      <h2>🎬 Muse AI (Tracking trực tiếp tab Chrome cá nhân có VPN Mỹ)</h2>
      <p className="muted small">
        Web <b>KHÔNG mở cửa sổ Chrome hay tab mới</b>. Extension chạy thẳng trong tab <code>https://muse.ai/</code> mà bạn tự mở trên Chrome cá nhân (đang bật VPN Mỹ &amp; đăng nhập sẵn).
      </p>
      <div className="grid2">
        <Field {...{ s, set }} path="museWebUrl" label="URL Muse AI" hint="Mặc định: https://muse.ai/" />
        <div className="stack" style={{ gap: 6, justifyContent: 'flex-end' }}>
          <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <span className={`badge ${status?.extensionConnected ? 'green' : 'gray'}`}>
              {status?.extensionConnected
                ? `🟢 Tab Muse AI cá nhân đang kết nối (${lastSeenSec ?? 0}s trước)`
                : '⚪ Chưa thấy tab muse.ai kết nối'}
            </span>
            {status?.extensionConnected && status?.autoTrack && (
              <span className="badge green">⚡ Auto-Track ON</span>
            )}
          </div>
          {status?.extensionConnected && status?.tabUrl && (
            <small className="muted mono" style={{ wordBreak: 'break-all' }}>{status.tabUrl}</small>
          )}
          <div className="row" style={{ gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <code className="small" style={{ flex: '1 1 180px', wordBreak: 'break-all' }}>{extPath}</code>
            <button type="button" className="small-btn" onClick={copyExtPath}>
              {copied ? '✓ Đã copy' : '📋 Copy đường dẫn'}
            </button>
          </div>
        </div>
      </div>
      <div className="alert small" style={{ background: 'var(--panel2)', border: '1px solid var(--line)', borderRadius: 8, padding: 10 }}>
        <b>3 bước kết nối nhanh:</b>
        <ol style={{ margin: '6px 0 0 18px', padding: 0 }}>
          <li>Mở <code>chrome://extensions</code> trên Chrome cá nhân → bấm <b>Reload 🔄</b> ở tiện ích <b>Video Studio – ChatGPT &amp; Muse AI Helper</b> (hoặc <i>Load unpacked</i> thư mục trên).</li>
          <li>Tự mở sẵn tab <code>https://muse.ai/</code> trên Chrome cá nhân đang bật <b>VPN Mỹ</b> và đăng nhập.</li>
          <li>Trong khung nổi góc dưới phải trên trang <code>muse.ai</code>, bật <b>⚡ Tự động theo dõi &amp; chạy</b> (hoặc bấm <b>🔍 Gửi DOM về Studio</b> nếu cần tinh chỉnh selector).</li>
        </ol>
      </div>
    </div>
  );
}

// Cookie affiliate.shopee.vn để server gọi thẳng API hoa hồng (không cần mở tab Chrome). Nút Thử gọi 1 sản phẩm thật bằng cookie
// đang gõ (chưa cần Lưu) và báo tên + hoa hồng đọc được, hoặc lý do lỗi (hết hạn / Shopee chặn).
function ShopeeAffiliatePanel({ s, set }) {
  const [result, setResult] = useState(null);
  const [status, setStatus] = useState(null);
  const [testing, setTesting] = useState(false);
  const [opening, setOpening] = useState(false);
  const value = s.shopeeAffiliateCookie || '';
  const refreshStatus = () => api.shopeeAffiliateStatus().then(setStatus).catch(() => {});
  useEffect(() => { refreshStatus(); }, []);
  const test = async () => {
    setTesting(true);
    setResult(null);
    try {
      const r = await api.testShopeeAffiliate(value);
      setResult(r);
      if (r?.status) setStatus(r.status);
      else await refreshStatus();
    } catch (e) {
      setResult({ ok: false, message: e.message });
    } finally {
      setTesting(false);
    }
  };
  const showBrowser = async () => {
    setOpening(true);
    setResult(null);
    try {
      const r = await api.showShopeeAffiliateBrowser();
      setResult(r);
      if (r?.status) setStatus(r.status);
      else await refreshStatus();
    } catch (e) {
      setResult({ ok: false, message: e.message });
    } finally {
      setOpening(false);
    }
  };
  return (
    <div className="stack">
      <label>
        Cookie affiliate.shopee.vn
        <textarea
          className="mono"
          rows={3}
          value={value}
          placeholder="SPC_EC=…; SPC_U=…; SPC_F=…; … (giá trị header Cookie của affiliate.shopee.vn)"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => set((prev) => ({ ...prev, shopeeAffiliateCookie: e.target.value }))}
        />
        <small className="muted">
          <b>Cách khuyên dùng (ổn định nhất, tránh lỗi 90309999):</b> Bấm nút <b>🪟 Mở Chrome Shopee</b> bên dưới — một cửa sổ Chrome riêng
          (hồ sơ <code>data/shopee-chrome</code>, cổng <code>9335</code>) sẽ hiện lên màn hình chính. Bạn tự đăng nhập <b>affiliate.shopee.vn</b> 1 lần
          ngay trong cửa sổ đó (trình duyệt tự nhớ phiên và chạy chung cho cả đọc hoa hồng lẫn lệnh <code>/shop</code>), sau đó thu nhỏ xuống taskbar.
          <br />
          <b>Tuỳ chọn:</b> Hoặc dán chuỗi header <code>Cookie</code> (F12 → Network → Request Headers trên <code>affiliate.shopee.vn</code>) vào ô này rồi
          bấm Thử kết nối. Dữ liệu chỉ lưu cục bộ trong <code>data/db.json</code> máy này, chỉ gửi tới shopee.vn.
        </small>
      </label>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <button type="button" className="primary" disabled={testing || opening} onClick={showBrowser} title="Mở cửa sổ Chrome riêng của Shopee (cổng 9335) hiện lên màn hình chính để bạn tự đăng nhập hoặc xác minh trực tiếp">
          {opening ? '⏳ Đang mở Chrome Shopee…' : '🪟 Mở Chrome Shopee'}
        </button>
        <button type="button" disabled={testing || opening} onClick={test} title="Kiểm tra kết nối Shopee Affiliate (dùng cookie đang gõ nếu có, hoặc dùng trực tiếp phiên đã đăng nhập trong cửa sổ Chrome Shopee)">
          {testing ? '⏳ Đang gọi Shopee qua Chrome riêng…' : '🔄 Thử kết nối / cookie'}
        </button>
        {result && <span className={result.ok ? 'ok small' : 'err small'}>{result.ok ? '✓ ' : '✗ '}{result.message}</span>}
      </div>
      {status && (
        <small className="muted">
          Trạng thái: {status.hasCookie ? 'đã lưu cookie' : 'chưa có cookie'} · Chrome Shopee: {status.browserOpen ? '🟢 đang mở' : '⚪ chưa mở'}
          {status.lastBlock?.summary ? ` · Lần bị Shopee từ chối gần nhất: ${status.lastBlock.summary}` : ''}
        </small>
      )}
      {result && !result.ok && result.reason === 'blocked' && (
        <small className="warn-text">Shopee đang từ chối request — bấm <b>🪟 Mở Chrome Shopee</b> để tự xem trạng thái đăng nhập / xác minh trực tiếp, hoặc dán cookie mới rồi thử lại.</small>
      )}
      {result && !result.ok && result.reason === 'notFound' && (
        <small className="muted">Cookie đã chạy được (Shopee trả lời), chỉ là sản phẩm mẫu không có ưu đãi Affiliate — cứ Lưu cài đặt và bóc link sản phẩm của bạn.</small>
      )}
    </div>
  );
}

function FlowPanel() {
  const [st, setSt] = useState(null);
  const { busy, error, run } = useAction();
  const check = () => api.flowStatus().then(setSt).catch(() => setSt(null));
  useEffect(() => {
    check();
    const t = setInterval(check, 4000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="stack flow-panel">
      <div className="alert warn small">
        Tự động hoá Flow không được Google hỗ trợ chính thức và có thể vi phạm điều khoản sử dụng — tài khoản Google có nguy cơ bị hạn chế/khoá.
        Nên dùng 1 tài khoản Google riêng cho việc này. Web không giải CAPTCHA: nếu Google hỏi xác minh, hãy tự làm trong cửa sổ Chrome.
      </div>
      <div className="row">
        <button className="primary" disabled={busy} onClick={() => run(async () => { await api.flowLaunch(); await check(); })}>
          {st?.running ? '🪟 Mở cửa sổ Chrome Flow' : '🌐 Mở Chrome & đăng nhập'}
        </button>
        <span>
          {!st ? '…' : !st.running ? '⚪ Chrome chưa mở' : !st.connected ? '🟠 Không kết nối được Chrome' : st.needsLogin ? '🟠 Đang chờ bạn đăng nhập' : st.flowOpen ? '🟢 Đã kết nối Flow' : '🟠 Chưa mở trang Flow'}
        </span>
      </div>
      <small className="muted">
        Chrome mở bằng hồ sơ riêng (data/flow-chrome), tách biệt với Chrome bạn đang dùng. Đăng nhập 1 lần, lần sau tự nhớ. Khi chạy bình thường cửa sổ
        chạy ngầm như hiện tại; mỗi khi Google Flow báo lỗi (ví dụ unusual activity, yêu cầu xác minh...), web tự bật cửa sổ Chrome của Flow lên màn hình để
        bạn xem và điều chỉnh trực tiếp.
      </small>
      {error && <div className="err">{error}</div>}
    </div>
  );
}

export default function SettingsPage({ state, refresh }) {
  const [s, set] = useState(state.settings);
  const [saved, setSaved] = useState(false);
  const [zernioStatus, setZernioStatus] = useState(null);
  const [zernioTesting, setZernioTesting] = useState(false);
  const { busy, error, run } = useAction();
  const f = { s, set };

  const checkZernio = async () => {
    if (!s.zernioApiKey?.trim()) {
      setZernioStatus({ error: 'Vui lòng nhập Zernio API Key trước' });
      return;
    }
    setZernioTesting(true);
    setZernioStatus(null);
    try {
      const res = await api.zernioAccounts(s.zernioApiKey.trim());
      setZernioStatus({ accounts: res.accounts || [] });
    } catch (e) {
      setZernioStatus({ error: e.message });
    } finally {
      setZernioTesting(false);
    }
  };

  const saveAll = () =>
    run(async () => {
      await api.saveSettings(s);
      await refresh();
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    });

  return (
    <section>
      <h1>Cài đặt</h1>
      <p className="muted small">Mọi thông tin lưu trong <code>data/db.json</code> trên máy của bạn.</p>

      <div className="card stack">
        <h2>Google Flow tự động</h2>
        <p className="muted small">Tạo video/ảnh bằng credit Flow, chạy lần lượt từng video trong 1 cửa sổ Chrome riêng.</p>
        <FlowPanel />
        <div className="grid3">
          <Field
            {...f}
            path="flowImageModel"
            label="Mô hình ảnh trên Flow"
            options={FLOW_IMAGE_MODEL_OPTIONS}
            hint="Áp dụng cho toàn bộ chỗ tạo ảnh (Ảnh model mặc đồ, làm sạch sản phẩm, tạo mặt sau, tách đồ bộ, bối cảnh, Fashion V2V…). Mặc định: Nano Banana 3."
          />
          {supportsFlowImageQuality(s.flowImageModel || 'Nano Banana 3') ? (
            <Field
              {...f}
              path="flowImageQuality"
              label="Chất lượng tạo ảnh (Nano Banana 3)"
              options={['2K', '1K']}
              hint="Chọn 1K hoặc 2K trên bảng Flow khi tạo bằng Nano Banana 3. Khi tải ảnh về máy luôn ưu tiên bản 2K."
            />
          ) : (
            <label>
              Chất lượng tạo ảnh
              <input type="text" value="Mặc định theo Flow (tải về bản 2K)" disabled />
              <small className="muted">
                {s.flowImageModel} không có tuỳ chọn 1K/2K trên bảng cài đặt Flow — hệ thống bỏ qua bước chọn 1K/2K và vẫn tải ảnh bản 2K.
              </small>
            </label>
          )}
          <Field
            {...f}
            path="flowVideoModel"
            label="Mô hình video trên Flow"
            options={['Omni 1.2 Flash', 'Omni 1.1 Flash', 'Veo 3.1 - Fast', 'Veo 3.1 - Quality', 'Veo 3.1 - Lite']}
            hint="Omni 1.2 Flash là bản mới nhất trên Flow; Omni 1.1 Flash tạo video 10s phân đoạn ổn định (15 credits)"
          />
          <Field
            {...f}
            path="flowDuration"
            label="Thời lượng video (Omni Flash)"
            options={['10s', '8s', '6s', '4s']}
            hint="Thời lượng tạo video trên Flow (mặc định 10s)"
          />
          <Field {...f} path="flowResolution" label="Độ phân giải trên Flow" options={['720p', '360p']} hint="Dành cho Omni Flash: 720p ≈ 15-20 credit, 360p ≈ 10 credit / video" />
          <Field {...f} path="flowVideoDownload" label="Chất lượng tải video về" options={['1080p', '720p']} hint="1080p: Flow phóng to rồi mới tải (chờ lâu hơn, Flow tính thêm credit cho mỗi video — menu Download ghi “1080p Upscaled · 5 credits”); lỗi thì tự lấy bản 720p. 720p: bản gốc, không tốn thêm. Áp dụng cho mọi video tải từ Flow." />
          <Field {...f} path="aspectRatio" label="Tỉ lệ khung hình" options={['9:16', '16:9']} />
          <Field {...f} path="flowProjectUrl" label="Dự án Flow dùng chung" hint="Để trống thì tự tạo dự án mới lần đầu" />
          <label>
            Âm thanh của video Flow tạo ra
            <select value={s.flowVideoAudio || 'flow'} onChange={(e) => set({ ...s, flowVideoAudio: e.target.value })}>
              <option value="flow">Để nguyên theo Flow</option>
              <option value="mute">Không có âm thanh (bật "Trả về video không có âm thanh")</option>
              <option value="sound">Có âm thanh (tắt "Trả về video không có âm thanh")</option>
            </select>
            <small className="muted">Trước mỗi lần tạo video, web tự bật/tắt công tắc này trong bảng cài đặt ⚙️ của dự án Flow</small>
          </label>
        </div>
        <label className="check">
          <input type="checkbox" checked={!!s.flowAutoAgree} onChange={(e) => set({ ...s, flowAutoAgree: e.target.checked })} />
          <span>
            <b>Tự bấm "I agree" ở hộp thoại "Rights to use this video" của Flow</b> mỗi lần tải video/ảnh lên.
            <br />
            <small className="muted">
              Tick nghĩa là bạn cam kết với Google cho mọi lần tải lên: bạn có đủ quyền với nội dung (kể cả nội dung có trẻ vị thành niên),
              không tạo nội dung vi phạm quyền người khác, lừa dối, quấy rối hay gây hại, và tuân thủ Google's Prohibited Use Policy.
              Bỏ tick thì công cụ sẽ dừng lại chờ bạn tự bấm.
            </small>
          </span>
        </label>
      </div>

      <MuseWebPanel s={s} set={set} />

      <div className="card stack">
        <h2>✨ Xoá Watermark Gemini (Không làm mờ) & Cấu hình Logo riêng</h2>
        <p className="muted small">
          Google Flow / Gemini trộn ngôi sao 4 cánh theo kênh Alpha bán trong suốt (~30–50%). Hệ thống sử dụng công thức <b>Khử ngược Alpha (Reverse-Alpha) + Vi-nội suy đường biên</b> chạy 100% nội bộ trên máy (0 phí, không gửi ảnh ra ngoài) để <b>khôi phục nguyên bản vân vải / nền gốc mà không hề làm mờ</b>.
        </p>

        <label className="check" style={{ background: 'var(--panel2)', padding: 12, borderRadius: 8, alignItems: 'flex-start' }}>
          <input
            type="checkbox"
            checked={s.autoCleanGeminiWatermark !== false}
            onChange={(e) => set({ ...s, autoCleanGeminiWatermark: e.target.checked })}
            style={{ marginTop: 3 }}
          />
          <span>
            <b>Tự động xoá sạch ngôi sao Gemini trên mọi ảnh Flow (Khuyên dùng · Miễn phí 100%)</b>
            <br />
            <small className="muted">
              Áp dụng ngay khi tải về ảnh 1K/2K từ Google Flow (Ảnh model mặc đồ, Sao chép Concept FB, Làm sạch ảnh sản phẩm/bối cảnh, Lấy từ Flow). Ảnh không có ngôi sao hoặc đã xoá rồi sẽ được giữ nguyên 100% bit gốc.
            </small>
          </span>
        </label>

        <div className="stack" style={{ background: 'var(--panel2)', padding: 12, borderRadius: 8 }}>
          <b>Chế độ mặc định khi ghép / xuất video:</b>
          <label className="check">
            <input
              type="radio"
              name="watermarkMode"
              checked={s.watermarkMode === 'unblend' || (!s.watermarkMode && s.removeWatermark !== false)}
              onChange={() => set({ ...s, watermarkMode: 'unblend', removeWatermark: true })}
            />
            <span>
              <b>✨ Khử ngược Alpha không làm mờ (Mặc định · Khuyên dùng)</b> — Khôi phục pixel thật bên dưới ngôi sao Gemini bằng bộ lọc <code>lut2</code>, sắc nét khi váy áo/chân lướt qua góc dưới phải.
            </span>
          </label>
          <label className="check">
            <input
              type="radio"
              name="watermarkMode"
              checked={s.watermarkMode === 'brand'}
              onChange={() => set({ ...s, watermarkMode: 'brand', removeWatermark: true })}
            />
            <span>
              <b>Đè Logo thương hiệu riêng</b> — Đè chữ handle kênh hoặc ảnh logo riêng lên đúng vị trí góc dưới phải để che kín ngôi sao Gemini và tăng nhận diện kênh.
            </span>
          </label>
          <label className="check">
            <input
              type="radio"
              name="watermarkMode"
              checked={s.watermarkMode === 'delogo'}
              onChange={() => set({ ...s, watermarkMode: 'delogo', removeWatermark: true })}
            />
            <span>
              <b>Nội suy delogo (Cổ điển)</b> — Làm mờ viền xung quanh để che logo (có thể để lại vệt mờ nếu nền nhiều chi tiết).
            </span>
          </label>
          <label className="check">
            <input
              type="radio"
              name="watermarkMode"
              checked={s.watermarkMode === 'off' || s.removeWatermark === false}
              onChange={() => set({ ...s, watermarkMode: 'off', removeWatermark: false })}
            />
            <span>
              <b>Không xử lý</b> — Giữ nguyên logo gốc của Flow/Gemini.
            </span>
          </label>
        </div>

        <GeminiWatermarkPlayground />

        <div className="stack">
          <h3>Cấu hình Logo riêng của bạn</h3>
          <div className="row" style={{ gap: 20 }}>
            <label className="check">
              <input
                type="radio"
                name="watermarkType"
                checked={s.watermarkType !== 'image'}
                onChange={() => set({ ...s, watermarkType: 'text' })}
              />
              <span>Dạng chữ (Tên kênh / Handle, vd: @bubine1601)</span>
            </label>
            <label className="check">
              <input
                type="radio"
                name="watermarkType"
                checked={s.watermarkType === 'image'}
                onChange={() => set({ ...s, watermarkType: 'image' })}
              />
              <span>Dạng hình ảnh (Logo PNG/JPG từ máy)</span>
            </label>
          </div>

          {s.watermarkType !== 'image' ? (
            <div className="grid2" style={{ alignItems: 'center' }}>
              <div className="stack">
                <Field
                  {...f}
                  path="watermarkText"
                  label="Chữ / Tên kênh / Handle hiển thị"
                  hint="Ví dụ: @bubine1601 hoặc Tên Shop của bạn. Sẽ hiển thị trong khung bo tròn đen mờ chuyên nghiệp."
                />
                <Field
                  {...f}
                  path="watermarkFontSize"
                  label="Cỡ chữ (px)"
                  type="number"
                  hint="Mặc định: 20px (Khuyến nghị 16 - 24 cho video dọc 720x1280)"
                />
              </div>

              <div className="stack" style={{ alignItems: 'center' }}>
                <small className="muted">Xem trước góc dưới video (tỉ lệ 9:16):</small>
                <div
                  style={{
                    position: 'relative',
                    width: 220,
                    height: 140,
                    background: 'linear-gradient(135deg, #2b3240, #14171d)',
                    borderRadius: 10,
                    border: '1px solid var(--line)',
                    overflow: 'hidden',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <span style={{ color: '#4d5566', fontSize: 11, userSelect: 'none' }}>Khung hình video</span>
                  <div
                    style={{
                      position: 'absolute',
                      right: 12,
                      bottom: 12,
                      background: 'rgba(0, 0, 0, 0.55)',
                      color: '#ffffff',
                      fontSize: `${Math.max(12, Math.min(24, (s.watermarkFontSize || 20) * 0.7))}px`,
                      fontWeight: 600,
                      padding: '4px 10px',
                      borderRadius: 6,
                      boxShadow: '0 2px 6px rgba(0,0,0,0.4)',
                      letterSpacing: '0.5px',
                    }}
                  >
                    {s.watermarkText?.trim() || '@kenh_cua_ban'}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="stack">
              <AssetPicker
                kind="logo"
                label="Chọn hoặc tải lên ảnh Logo thương hiệu (PNG không nền / JPG)"
                assets={state.assets || []}
                value={s.watermarkImageId}
                onChange={(id) => set({ ...s, watermarkImageId: id || '' })}
                refresh={refresh}
                state={state}
              />
              <small className="muted">
                Logo ảnh sẽ được tự động thu nhỏ vừa vặn (~64-80px) và đặt chính xác đè lên ngôi sao Gemini ở góc dưới phải.
              </small>
            </div>
          )}
        </div>
      </div>

      <div className="card stack">
        <h2>Hoa hồng Shopee (affiliate.shopee.vn)</h2>
        <p className="muted small">
          Khi bóc link Shopee, web đọc <b>hoa hồng ước tính</b> (và cả giá, tên, ảnh — nên không cần mở trang sản phẩm nữa) từ API "Chi tiết hoa hồng" của
          affiliate.shopee.vn, gọi trong một Chrome riêng thu nhỏ mà web tự đăng nhập bằng cookie dán ở đây. Hoa hồng đi theo ảnh vào bảng Mã &amp; sản phẩm và
          cột "Hoa hồng Shopee (đ)" của Excel. Để trống thì không có hoa hồng tự động (nhập tay).
        </p>
        <ShopeeAffiliatePanel {...f} />
      </div>

      <div className="card stack">
        <h2>Gemini AI (Chuẩn hoá dữ liệu sàn TMĐT)</h2>
        <p className="muted small">
          Dùng AI để tự động làm sạch từ rác (Chính hãng, Freeship, Sale...), trích xuất 2-3 tính năng nổi bật cho kịch bản video và chuẩn hóa giá VND từ link Shopee, Lazada, TikTok Shop.
        </p>
        <div className="grid2">
          <Field {...f} path="geminiApiKey" label="Gemini API Key" type="password" hint="Lấy API key miễn phí tại Google AI Studio (aistudio.google.com). Để trống sẽ dùng bộ lọc Regex thông minh." />
          <Field {...f} path="geminiModel" label="Model Gemini" options={['gemini-2.5-flash', 'gemini-3.8-flash', 'gemini-3.1-flash-lite', 'gemini-3.5-flash', 'gemini-1.5-flash', 'gemini-1.5-pro']} hint="Khuyên dùng gemini-2.5-flash (tốc độ 1s, cực kỳ ổn định). Nếu gemini-3.8-flash bị quá tải 503 hoặc nghẽn mạng, hệ thống sẽ tự động chuyển sang gemini-2.5-flash." />
        </div>
      </div>

      <div className="card stack">
        <div className="row between">
          <div>
            <h2>Zernio API (Tự động & Lên lịch đăng đa nền tảng)</h2>
            <p className="muted small">
              Kết nối một API duy nhất để đăng và <b>hẹn giờ tự động</b> lên TikTok, Instagram, Facebook, YouTube, Threads... (Zernio tự đăng vào đúng giờ hẹn trên cloud, không cần máy tính mở).
            </p>
          </div>
          {s.zernioApiKey && (
            <button
              type="button"
              disabled={busy || zernioTesting}
              onClick={checkZernio}
            >
              {zernioTesting ? '⏳ Đang kiểm tra…' : '🔄 Kiểm tra kết nối'}
            </button>
          )}
        </div>
        <div className="grid2">
          <Field
            {...f}
            path="zernioApiKey"
            label="Zernio API Key"
            type="password"
            hint="Lấy API key tại zernio.com -> Dashboard -> API Keys."
          />
        </div>

        {zernioStatus && (
          <div className={`alert ${zernioStatus.error ? '' : 'ok'} small`} style={{ margin: 0 }}>
            {zernioStatus.error ? (
              <span>❌ Kết nối thất bại: {zernioStatus.error}</span>
            ) : (
              <div className="stack" style={{ gap: 6 }}>
                <span>✅ Kết nối Zernio thành công!</span>
                {zernioStatus.accounts?.length > 0 ? (
                  <div>
                    <span className="muted">Tài khoản đã liên kết ({zernioStatus.accounts.length}):</span>
                    <div className="row wrap" style={{ marginTop: 4, gap: 6 }}>
                      {zernioStatus.accounts.map((acc) => (
                        <span key={acc._id || acc.id} className="badge blue">
                          {acc.platform.toUpperCase()}: {acc.name || acc.username || acc._id}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : (
                  <span className="muted">
                    Chưa có tài khoản mạng xã hội nào được liên kết trong Zernio. Hãy vào trang <b>zernio.com</b> để liên kết các kênh của bạn (TikTok, YouTube, Facebook, v.v.).
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        <div className="card stack" style={{ border: '1px solid #fe2c5544', background: 'rgba(254, 44, 85, 0.03)', borderRadius: 10, padding: 14, margin: '8px 0 0' }}>
          <h3>🛍️ Cài đặt mặc định TikTok Shop Affiliate</h3>
          <p className="muted small">Cấu hình sẵn link tiếp thị liên kết và lời kêu gọi mua hàng (CTA) để tự động điền khi đăng hoặc lên lịch video TikTok qua Zernio.</p>
          <div className="grid2">
            <Field {...f} path="tiktokShop.defaultLink" label="Link Affiliate mặc định" hint="https://vt.tiktok.com/... hoặc link showcase của bạn" />
            <Field {...f} path="tiktokShop.defaultCta" label="Lời kêu gọi mua hàng (CTA) mặc định" hint="Ví dụ: 🛒 Xem ngay sản phẩm trong giỏ hàng hoặc tại:" />
          </div>
          <div className="row wrap gap-md">
            <label className="check">
              <input
                type="checkbox"
                checked={s.tiktokShop?.enabled || false}
                onChange={(e) => set({ ...s, tiktokShop: { ...(s.tiktokShop || {}), enabled: e.target.checked } })}
              />
              <span>Mặc định bật gắn TikTok Shop Affiliate khi đăng video</span>
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={s.tiktokShop?.autoAppendCaption ?? true}
                onChange={(e) => set({ ...s, tiktokShop: { ...(s.tiktokShop || {}), autoAppendCaption: e.target.checked } })}
              />
              <span>Tự động nối link vào Caption / Mô tả</span>
            </label>
          </div>
        </div>
      </div>

      <div className="card stack">
        <h2>Mạng xã hội (Trực tiếp qua Token cá nhân)</h2>
        <p className="muted small">Mỗi nền tảng cần tạo app developer và cấp quyền đăng video. Hướng dẫn chi tiết trong README.md.</p>
        <h3>TikTok</h3>
        <div className="grid3">
          <Field {...f} path="tiktok.accessToken" label="Access token" type="password" hint="Scope video.publish" />
          <Field {...f} path="tiktok.privacy" label="Quyền riêng tư" options={['SELF_ONLY', 'PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR']} hint="App chưa được TikTok duyệt chỉ đăng được SELF_ONLY" />
        </div>
        <h3>Instagram</h3>
        <div className="grid3">
          <Field {...f} path="instagram.igUserId" label="IG User ID" />
          <Field {...f} path="instagram.accessToken" label="Access token" type="password" />
        </div>
        <h3>Threads</h3>
        <div className="grid3">
          <Field {...f} path="threads.userId" label="Threads User ID" />
          <Field {...f} path="threads.accessToken" label="Access token" type="password" />
          <Field {...f} path="publicBaseUrl" label="URL public của server" hint="Threads tải video qua URL, vd. https://xxx.trycloudflare.com" />
        </div>
        <h3>Facebook Page</h3>
        <div className="grid3">
          <Field {...f} path="facebook.pageId" label="Page ID" />
          <Field {...f} path="facebook.pageToken" label="Page access token" type="password" />
        </div>
        <h3>YouTube</h3>
        <div className="grid3">
          <Field {...f} path="youtube.clientId" label="OAuth Client ID" />
          <Field {...f} path="youtube.clientSecret" label="Client secret" type="password" />
          <Field {...f} path="youtube.refreshToken" label="Refresh token" type="password" />
          <Field {...f} path="youtube.privacy" label="Quyền riêng tư" options={['private', 'unlisted', 'public']} />
        </div>
      </div>

      <div className="row sticky-save">
        <button className="primary" disabled={busy} onClick={saveAll}>💾 Lưu cài đặt</button>
        {saved && <span className="ok">Đã lưu</span>}
        {error && <span className="err">{error}</span>}
      </div>
    </section>
  );
}

function GeminiWatermarkPlayground() {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [res, setRes] = useState(null);
  const [split, setSplit] = useState(50);
  const [zoomCorner, setZoomCorner] = useState(true);

  const handleFile = async (file) => {
    if (!file) return;
    setBusy(true);
    setErr('');
    try {
      const data = await api.removeGeminiWatermarkTool(file);
      setRes(data);
      setSplit(50);
    } catch (e) {
      setErr(e.message || 'Xoá watermark thất bại');
    } finally {
      setBusy(false);
    }
  };

  const zoomOrigin = res?.cx && res?.width && res?.cy && res?.height
    ? `${Math.min(100, Math.max(0, (res.cx / res.width) * 100)).toFixed(1)}% ${Math.min(100, Math.max(0, (res.cy / res.height) * 100)).toFixed(1)}%`
    : '84% 91%';

  const imgStyle = {
    width: '100%',
    height: '100%',
    objectFit: 'contain',
    display: 'block',
    transform: zoomCorner && res?.detected ? 'scale(3.2)' : 'scale(1)',
    transformOrigin: zoomOrigin,
    transition: 'transform 0.2s ease',
  };

  return (
    <div className="stack" style={{ background: 'var(--panel2)', padding: 12, borderRadius: 8, gap: 10 }}>
      <div className="row between" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <div>
          <b>🪄 Công cụ xoá Watermark ảnh Gemini/Flow lẻ (So sánh Trước / Sau)</b>
          <div className="muted small">Tải lên bất kỳ ảnh PNG/JPG nào từ Google Flow hoặc Gemini Web để xoá sạch ngôi sao không mờ và tải về độ phân giải gốc (0 phí).</div>
        </div>
        <label className="small-btn primary" style={{ cursor: busy ? 'wait' : 'pointer' }}>
          {busy ? '⏳ Đang xử lý…' : '📤 Chọn ảnh xoá ngay'}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            disabled={busy}
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) handleFile(f);
            }}
          />
        </label>
      </div>

      {err && <div className="err small">{err}</div>}

      {res && (
        <div className="stack" style={{ gap: 8 }}>
          <div className="row between" style={{ flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <small className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              {res.applied ? (
                <span className="badge green">
                  ✨ Đã xoá sạch ngôi sao · α={Math.round((res.alpha || 0) * 100)}% · {res.width}×{res.height} · {res.elapsedMs}ms
                </span>
              ) : (
                <span className="badge">
                  ✓ Không phát hiện ngôi sao Gemini ({res.width}×{res.height}) — giữ nguyên ảnh gốc
                </span>
              )}
            </small>
            <div className="row" style={{ gap: 8, alignItems: 'center' }}>
              {res.detected && (
                <label className="check small">
                  <input type="checkbox" checked={zoomCorner} onChange={(e) => setZoomCorner(e.target.checked)} />
                  🔍 Phóng to góc ngôi sao
                </label>
              )}
              <a className="small-btn primary" href={res.afterUrl} download={res.downloadName}>
                ⬇ Tải ảnh sạch gốc
              </a>
            </div>
          </div>

          <div
            style={{
              position: 'relative',
              width: '100%',
              maxWidth: 460,
              height: 360,
              margin: '0 auto',
              background: '#0d0f14',
              borderRadius: 8,
              border: '1px solid var(--line)',
              overflow: 'hidden',
              userSelect: 'none',
            }}
          >
            <img src={res.beforeUrl} alt="Trước khi xoá" style={{ ...imgStyle, position: 'absolute', inset: 0 }} />
            <div
              style={{
                position: 'absolute',
                inset: 0,
                clipPath: `inset(0 0 0 ${split}%)`,
              }}
            >
              <img src={res.afterUrl} alt="Sau khi xoá" style={imgStyle} />
            </div>
            <div
              style={{
                position: 'absolute',
                top: 0,
                bottom: 0,
                left: `${split}%`,
                width: 2,
                background: '#fff',
                boxShadow: '0 0 6px rgba(0,0,0,0.8)',
                pointerEvents: 'none',
              }}
            />
            <span style={{ position: 'absolute', top: 8, left: 8, background: 'rgba(0,0,0,0.65)', color: '#fff', fontSize: 11, padding: '2px 7px', borderRadius: 4 }}>
              Trước
            </span>
            <span style={{ position: 'absolute', top: 8, right: 8, background: 'rgba(16,185,129,0.85)', color: '#fff', fontSize: 11, padding: '2px 7px', borderRadius: 4 }}>
              Sau (Không mờ)
            </span>
          </div>

          <div className="row" style={{ maxWidth: 460, width: '100%', margin: '0 auto', gap: 8, alignItems: 'center' }}>
            <small className="muted">Trước</small>
            <input
              type="range"
              min={0}
              max={100}
              value={split}
              onChange={(e) => setSplit(Number(e.target.value))}
              style={{ flex: 1 }}
            />
            <small className="muted">Sau</small>
          </div>
        </div>
      )}
    </div>
  );
}
