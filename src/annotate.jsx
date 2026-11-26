import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const saved = new WeakMap();
export function Dialog({ label, onCancel, children, className = '' }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      className={'mw-dialog ' + className}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
    >
      {children}
    </dialog>,
    document.body,
  );
}

function rectangle(p, q) {
  return {
    x: Math.min(p.x, q.x),
    y: Math.min(p.y, q.y),
    w: Math.abs(p.x - q.x),
    h: Math.abs(p.y - q.y),
    note: '',
  };
}
function location(e) {
  const r = e.currentTarget.getBoundingClientRect();
  const unit = (n) => Math.max(0, Math.min(1, n));
  return { x: unit((e.clientX - r.left) / r.width), y: unit((e.clientY - r.top) / r.height) };
}
function linesOf(ctx, text, width) {
  const lines = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const c of paragraph) {
      if (line && ctx.measureText(line + c).width > width) {
        lines.push(line);
        line = '';
      }
      line += c;
    }
    lines.push(line);
  }
  return lines;
}
export async function drawImageNotes(image, boxes, name) {
  const canvas = document.createElement('canvas');
  // Bound output pixels while retaining enough resolution for screenshot text.
  const scale = Math.min(1, 3600 / Math.max(image.naturalWidth, image.naturalHeight));
  const w = Math.max(1, Math.round(image.naturalWidth * scale)),
    h = Math.max(1, Math.round(image.naturalHeight * scale));
  const width = Math.max(640, w),
    font = Math.max(18, Math.round(width / 65)),
    pad = font;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建批注图片。');
  ctx.font = font + 'px sans-serif';
  const notes = boxes.map((b, i) => linesOf(ctx, i + 1 + '. ' + b.note, width - 2 * pad));
  const lineHeight = Math.ceil(font * 1.5);
  const height = h + 2 * pad + notes.reduce((n, lines) => n + (lines.length + 0.4) * lineHeight, 0);
  if (height > 12000 || height * width > 24000000) throw new Error('批注过长，请减少文字再保存。');
  canvas.width = width;
  canvas.height = Math.ceil(height);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, canvas.height);
  ctx.drawImage(image, 0, 0, w, h);
  const size = Math.max(14, Math.min(font, Math.round(w / 10))),
    stroke = Math.max(2, size / 7);
  boxes.forEach((b, i) => {
    const x = b.x * w,
      y = b.y * h;
    ctx.lineWidth = stroke;
    ctx.strokeStyle = '#df263b';
    ctx.strokeRect(x, y, b.w * w, b.h * h);
    const tagX = Math.max(0, Math.min(x, w - size * 1.65)),
      tagY = Math.max(0, Math.min(y, h - size * 1.35));
    ctx.fillStyle = '#b5142b';
    ctx.fillRect(tagX, tagY, size * 1.65, size * 1.35);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold ' + size + 'px sans-serif';
    ctx.fillText(String(i + 1), tagX + 2, tagY + size);
  });
  ctx.fillStyle = '#18202d';
  ctx.font = font + 'px sans-serif';
  let y = h + pad + font;
  for (const lines of notes) {
    for (const line of lines) {
      ctx.fillText(line, pad, y);
      y += lineHeight;
    }
    y += 0.4 * lineHeight;
  }
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('无法导出批注图片。');
  return new File([blob], name.replace(/\.[^.]*$/, '') + '-批注.png', { type: 'image/png' });
}

export function Annotation({ attachment, onApply, onClose }) {
  const original = saved.get(attachment.file) ?? { file: attachment.file, boxes: [] };
  const [boxes, setBoxes] = useState(original.boxes),
    [url, setUrl] = useState(''),
    [drag, setDrag] = useState(null);
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const image = useRef(null),
    start = useRef(null);
  useEffect(() => {
    const src = URL.createObjectURL(original.file);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [original.file]);
  async function save() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const file = await drawImageNotes(image.current, boxes, original.file.name);
      await onApply(attachment, file);
      saved.set(file, { file: original.file, boxes });
      onClose();
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }
  return (
    <Dialog
      label="截图批注"
      onCancel={() => {
        if (!busy) onClose();
      }}
    >
      <header>
        <strong>截图批注</strong>
        <span>{original.file.name}</span>
      </header>
      <p>在图上拖出矩形，然后为编号写一句说明。</p>
      <div className="mw-image-scroll">
        <div
          className="mw-image"
          onPointerDown={(e) => {
            if (busy || e.button !== 0 || !image.current?.naturalWidth || boxes.length >= 30)
              return;
            e.currentTarget.setPointerCapture(e.pointerId);
            start.current = location(e);
            setDrag(rectangle(start.current, start.current));
          }}
          onPointerMove={(e) => {
            if (start.current) setDrag(rectangle(start.current, location(e)));
          }}
          onPointerCancel={() => {
            start.current = null;
            setDrag(null);
          }}
          onPointerUp={(e) => {
            if (!start.current) return;
            const b = rectangle(start.current, location(e));
            start.current = null;
            setDrag(null);
            if (b.w > 0.005 && b.h > 0.005) setBoxes((v) => [...v, b]);
          }}
        >
          <img
            ref={image}
            alt="待批注截图"
            src={url || undefined}
            draggable="false"
            onError={() => setError('图片读取失败。')}
          />
          {[...boxes, ...(drag ? [drag] : [])].map((b, i) => (
            <span
              className="mw-region"
              key={i}
              style={{
                left: b.x * 100 + '%',
                top: b.y * 100 + '%',
                width: b.w * 100 + '%',
                height: b.h * 100 + '%',
              }}
            >
              <b>{i + 1}</b>
            </span>
          ))}
        </div>
      </div>
      <div className="mw-notes">
        {boxes.map((b, i) => (
          <label key={i}>
            <b>{i + 1}</b>
            <input
              aria-label={'批注 ' + (i + 1)}
              maxLength={500}
              value={b.note}
              disabled={busy}
              placeholder="这个位置需要改什么？"
              onChange={(e) =>
                setBoxes((v) =>
                  v.map((box, j) => (j === i ? { ...box, note: e.target.value } : box)),
                )
              }
            />
            <button
              aria-label={'删除批注 ' + (i + 1)}
              disabled={busy}
              onClick={() => setBoxes((v) => v.filter((_, j) => j !== i))}
            >
              删除
            </button>
          </label>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      <footer>
        <button disabled={busy} onClick={onClose}>
          取消
        </button>
        <button
          className="mw-primary"
          disabled={busy || !boxes.length || boxes.some((b) => !b.note.trim())}
          onClick={save}
        >
          {busy ? '保存中…' : '使用批注图'}
        </button>
      </footer>
    </Dialog>
  );
}
