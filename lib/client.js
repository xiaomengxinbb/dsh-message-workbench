window.__ModuleLoader__.load({ id: "dsh-message-workbench", factory: (require) => {
const module = { exports: {} }; const exports = module.exports;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/client.jsx
var client_exports = {};
__export(client_exports, {
  apply: () => apply,
  inject: () => inject
});
module.exports = __toCommonJS(client_exports);
var import_react3 = require("react");
var import_react_dom2 = require("react-dom");
var import_dsh_client_ui_primitives = require("@deepseek-ai/dsh-client-ui-primitives");

// src/annotate.jsx
var import_react = require("react");
var import_react_dom = require("react-dom");
var import_jsx_runtime = require("react/jsx-runtime");
var saved = /* @__PURE__ */ new WeakMap();
function Dialog({ label, onCancel, children, className = "" }) {
  const ref = (0, import_react.useRef)(null);
  (0, import_react.useEffect)(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);
  return (0, import_react_dom.createPortal)(
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
      "dialog",
      {
        ref,
        className: "mw-dialog " + className,
        "aria-label": label,
        onCancel: (e) => {
          e.preventDefault();
          onCancel();
        },
        children
      }
    ),
    document.body
  );
}
function rectangle(p, q) {
  return {
    x: Math.min(p.x, q.x),
    y: Math.min(p.y, q.y),
    w: Math.abs(p.x - q.x),
    h: Math.abs(p.y - q.y),
    note: ""
  };
}
function location(e) {
  const r = e.currentTarget.getBoundingClientRect();
  const unit = (n) => Math.max(0, Math.min(1, n));
  return { x: unit((e.clientX - r.left) / r.width), y: unit((e.clientY - r.top) / r.height) };
}
function linesOf(ctx, text, width) {
  const lines = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const c of paragraph) {
      if (line && ctx.measureText(line + c).width > width) {
        lines.push(line);
        line = "";
      }
      line += c;
    }
    lines.push(line);
  }
  return lines;
}
async function drawImageNotes(image, boxes, name) {
  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 3600 / Math.max(image.naturalWidth, image.naturalHeight));
  const w = Math.max(1, Math.round(image.naturalWidth * scale)), h = Math.max(1, Math.round(image.naturalHeight * scale));
  const width = Math.max(640, w), font = Math.max(18, Math.round(width / 65)), pad = font;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("\u65E0\u6CD5\u521B\u5EFA\u6279\u6CE8\u56FE\u7247\u3002");
  ctx.font = font + "px sans-serif";
  const notes = boxes.map((b, i) => linesOf(ctx, i + 1 + ". " + b.note, width - 2 * pad));
  const lineHeight = Math.ceil(font * 1.5);
  const height = h + 2 * pad + notes.reduce((n, lines) => n + (lines.length + 0.4) * lineHeight, 0);
  if (height > 12e3 || height * width > 24e6) throw new Error("\u6279\u6CE8\u8FC7\u957F\uFF0C\u8BF7\u51CF\u5C11\u6587\u5B57\u518D\u4FDD\u5B58\u3002");
  canvas.width = width;
  canvas.height = Math.ceil(height);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, canvas.height);
  ctx.drawImage(image, 0, 0, w, h);
  const size = Math.max(14, Math.min(font, Math.round(w / 10))), stroke = Math.max(2, size / 7);
  boxes.forEach((b, i) => {
    const x = b.x * w, y2 = b.y * h;
    ctx.lineWidth = stroke;
    ctx.strokeStyle = "#df263b";
    ctx.strokeRect(x, y2, b.w * w, b.h * h);
    const tagX = Math.max(0, Math.min(x, w - size * 1.65)), tagY = Math.max(0, Math.min(y2, h - size * 1.35));
    ctx.fillStyle = "#b5142b";
    ctx.fillRect(tagX, tagY, size * 1.65, size * 1.35);
    ctx.fillStyle = "#fff";
    ctx.font = "bold " + size + "px sans-serif";
    ctx.fillText(String(i + 1), tagX + 2, tagY + size);
  });
  ctx.fillStyle = "#18202d";
  ctx.font = font + "px sans-serif";
  let y = h + pad + font;
  for (const lines of notes) {
    for (const line of lines) {
      ctx.fillText(line, pad, y);
      y += lineHeight;
    }
    y += 0.4 * lineHeight;
  }
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("\u65E0\u6CD5\u5BFC\u51FA\u6279\u6CE8\u56FE\u7247\u3002");
  return new File([blob], name.replace(/\.[^.]*$/, "") + "-\u6279\u6CE8.png", { type: "image/png" });
}
function Annotation({ attachment, onApply, onClose }) {
  const original = saved.get(attachment.file) ?? { file: attachment.file, boxes: [] };
  const [boxes, setBoxes] = (0, import_react.useState)(original.boxes), [url, setUrl] = (0, import_react.useState)(""), [drag, setDrag] = (0, import_react.useState)(null);
  const [error, setError] = (0, import_react.useState)(""), [busy, setBusy] = (0, import_react.useState)(false);
  const image = (0, import_react.useRef)(null), start = (0, import_react.useRef)(null);
  (0, import_react.useEffect)(() => {
    const src = URL.createObjectURL(original.file);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [original.file]);
  async function save() {
    if (busy) return;
    setBusy(true);
    setError("");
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
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
    Dialog,
    {
      label: "\u622A\u56FE\u6279\u6CE8",
      onCancel: () => {
        if (!busy) onClose();
      },
      children: [
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("header", { children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("strong", { children: "\u622A\u56FE\u6279\u6CE8" }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { children: original.file.name })
        ] }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { children: "\u5728\u56FE\u4E0A\u62D6\u51FA\u77E9\u5F62\uFF0C\u7136\u540E\u4E3A\u7F16\u53F7\u5199\u4E00\u53E5\u8BF4\u660E\u3002" }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "mw-image-scroll", children: /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
          "div",
          {
            className: "mw-image",
            onPointerDown: (e) => {
              if (busy || e.button !== 0 || !image.current?.naturalWidth || boxes.length >= 30)
                return;
              e.currentTarget.setPointerCapture(e.pointerId);
              start.current = location(e);
              setDrag(rectangle(start.current, start.current));
            },
            onPointerMove: (e) => {
              if (start.current) setDrag(rectangle(start.current, location(e)));
            },
            onPointerCancel: () => {
              start.current = null;
              setDrag(null);
            },
            onPointerUp: (e) => {
              if (!start.current) return;
              const b = rectangle(start.current, location(e));
              start.current = null;
              setDrag(null);
              if (b.w > 5e-3 && b.h > 5e-3) setBoxes((v) => [...v, b]);
            },
            children: [
              /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                "img",
                {
                  ref: image,
                  alt: "\u5F85\u6279\u6CE8\u622A\u56FE",
                  src: url || void 0,
                  draggable: "false",
                  onError: () => setError("\u56FE\u7247\u8BFB\u53D6\u5931\u8D25\u3002")
                }
              ),
              [...boxes, ...drag ? [drag] : []].map((b, i) => /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
                "span",
                {
                  className: "mw-region",
                  style: {
                    left: b.x * 100 + "%",
                    top: b.y * 100 + "%",
                    width: b.w * 100 + "%",
                    height: b.h * 100 + "%"
                  },
                  children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("b", { children: i + 1 })
                },
                i
              ))
            ]
          }
        ) }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsx)("div", { className: "mw-notes", children: boxes.map((b, i) => /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("label", { children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("b", { children: i + 1 }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            "input",
            {
              "aria-label": "\u6279\u6CE8 " + (i + 1),
              maxLength: 500,
              value: b.note,
              disabled: busy,
              placeholder: "\u8FD9\u4E2A\u4F4D\u7F6E\u9700\u8981\u6539\u4EC0\u4E48\uFF1F",
              onChange: (e) => setBoxes(
                (v) => v.map((box, j) => j === i ? { ...box, note: e.target.value } : box)
              )
            }
          ),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            "button",
            {
              "aria-label": "\u5220\u9664\u6279\u6CE8 " + (i + 1),
              disabled: busy,
              onClick: () => setBoxes((v) => v.filter((_, j) => j !== i)),
              children: "\u5220\u9664"
            }
          )
        ] }, i)) }),
        error && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("p", { role: "alert", children: error }),
        /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("footer", { children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { disabled: busy, onClick: onClose, children: "\u53D6\u6D88" }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            "button",
            {
              className: "mw-primary",
              disabled: busy || !boxes.length || boxes.some((b) => !b.note.trim()),
              onClick: save,
              children: busy ? "\u4FDD\u5B58\u4E2D\u2026" : "\u4F7F\u7528\u6279\u6CE8\u56FE"
            }
          )
        ] })
      ]
    }
  );
}

// src/file-review.jsx
var import_react2 = require("react");
var import_jsx_runtime2 = require("react/jsx-runtime");
function difference(left, right) {
  if (left === null && right === null) return "\u6587\u4EF6\u5185\u5BB9\u65E0\u6CD5\u6309\u6587\u672C\u663E\u793A\u3002";
  const a = left === null ? [] : left.split("\n"), b = right === null ? [] : right.split("\n");
  let first = 0, tail = 0;
  while (first < a.length && first < b.length && a[first] === b[first]) first++;
  while (tail < a.length - first && tail < b.length - first && a[a.length - 1 - tail] === b[b.length - 1 - tail])
    tail++;
  if (first === a.length && first === b.length) return "\u6587\u672C\u5185\u5BB9\u76F8\u540C\u3002";
  const removed = a.slice(first, a.length - tail), inserted = b.slice(first, b.length - tail);
  const bounded = (lines, sign) => [
    ...lines.slice(0, 120).map((l) => sign + " " + l.slice(0, 1e3)),
    ...lines.length > 120 ? ["\u2026 \u53E6\u6709 " + (lines.length - 120) + " \u884C"] : []
  ];
  return ["\u7B2C " + (first + 1) + " \u884C\u8D77", ...bounded(removed, "\u2212"), ...bounded(inserted, "+")].join(
    "\n"
  );
}
var labels = {
  ready: "\u53EF\u56DE\u9000",
  conflict: "\u4E0E\u5F53\u524D\u6587\u4EF6\u51B2\u7A81",
  review: "\u547D\u4EE4\u6267\u884C\u671F\u95F4\u53D1\u751F\u53D8\u5316\uFF0C\u9700\u786E\u8BA4\u5F52\u5C5E",
  unavailable: "\u7F3A\u5C11\u5B8C\u6574\u5FEB\u7167\uFF0C\u4FDD\u7559\u5F53\u524D\u6587\u4EF6"
};
function FileReview({ plan, load, send, close }) {
  const [mode, setMode] = (0, import_react2.useState)(
    plan.token && plan.files.some((f) => f.status !== "unavailable") ? "undo" : "keep"
  ), [choices, setChoices] = (0, import_react2.useState)(/* @__PURE__ */ new Map()), [details, setDetails] = (0, import_react2.useState)(/* @__PURE__ */ new Map()), [error, setError] = (0, import_react2.useState)(""), [loading, setLoading] = (0, import_react2.useState)(null);
  function choose(name, value) {
    setChoices((prev) => new Map(prev).set(name, value));
  }
  async function inspect(name) {
    if (details.has(name)) return details.get(name);
    setLoading(name);
    setError("");
    try {
      const fresh = await load(name);
      if (fresh.token !== plan.token)
        throw new Error("\u6587\u4EF6\u5DF2\u66F4\u65B0\uFF0C\u8BF7\u8FD4\u56DE\u7F16\u8F91\u5668\uFF0C\u518D\u70B9\u53D1\u9001\u4EE5\u5237\u65B0\u9884\u89C8\u3002");
      const item = fresh.files.find((f) => f.name === name);
      if (!item) throw new Error("\u6587\u4EF6\u8BB0\u5F55\u5DF2\u53D8\u5316\u3002");
      setDetails((prev) => new Map(prev).set(name, item));
      return item;
    } catch (e) {
      setError(e.message);
      return null;
    } finally {
      setLoading(null);
    }
  }
  const ready = mode === "keep" || plan.files.every((f) => {
    const c = choices.get(f.name);
    return f.status === "ready" || f.status === "unavailable" || c && (c.mode !== "manual" || typeof c.text === "string" && !/^(<<<<<<<|\|\|\|\|\|\|\||=======|>>>>>>>)( |$)/m.test(c.text));
  });
  return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(Dialog, { label: "\u786E\u8BA4\u6587\u4EF6\u56DE\u9000", onCancel: close, className: "mw-files", children: [
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("header", { children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("strong", { children: "\u91CD\u53D1\u524D\u7684\u6587\u4EF6\u6539\u52A8" }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("span", { children: [
        plan.files.length,
        " \u4E2A\u6587\u4EF6"
      ] })
    ] }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("fieldset", { children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("legend", { children: "\u53D1\u9001\u65B9\u5F0F" }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          "input",
          {
            type: "radio",
            name: "mw-file-mode",
            checked: mode === "undo",
            disabled: !plan.token || !plan.files.some((f) => f.status !== "unavailable"),
            onChange: () => setMode("undo")
          }
        ),
        " ",
        "\u56DE\u9000\u6587\u4EF6\u5E76\u91CD\u53D1"
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("label", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          "input",
          {
            type: "radio",
            name: "mw-file-mode",
            checked: mode === "keep",
            onChange: () => setMode("keep")
          }
        ),
        " ",
        "\u4FDD\u7559\u6587\u4EF6\u5E76\u91CD\u53D1"
      ] })
    ] }),
    plan.warnings.map((w) => /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { children: w }, w)),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("ul", { children: plan.files.map((f) => {
      const detail = details.get(f.name), c = choices.get(f.name);
      return /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("li", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("strong", { children: f.name }),
        /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("small", { children: [
          f.action,
          " \xB7",
          " ",
          f.dirs?.length ? "\u9700\u786E\u8BA4\u91CD\u5EFA\u76EE\u5F55\uFF1A" + f.dirs.join("\u3001") : labels[f.status]
        ] }),
        mode === "undo" && f.status !== "unavailable" && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(
          "select",
          {
            "aria-label": f.name + " \u7684\u5904\u7406\u65B9\u5F0F",
            value: c?.mode ?? (f.status === "ready" ? "undo" : ""),
            onChange: async (e) => {
              const choice = e.target.value;
              if (choice === "manual") {
                const d = await inspect(f.name);
                if (d) choose(f.name, { mode: "manual", text: d.draft ?? d.current ?? "" });
              } else choose(f.name, { mode: choice });
            },
            children: [
              f.status !== "ready" && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "", disabled: true, children: "\u8BF7\u9009\u62E9\u5904\u7406\u65B9\u5F0F" }),
              f.status !== "conflict" && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "undo", children: "\u56DE\u9000\u8FD9\u9879\u6539\u52A8" }),
              /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "keep", children: "\u4FDD\u7559\u5F53\u524D\u6587\u4EF6" }),
              f.status === "conflict" && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "original", children: "\u6062\u590D\u6574\u4EFD\u6587\u4EF6\u5230\u6539\u52A8\u524D\uFF08\u8986\u76D6\u5F53\u524D\u7248\u672C\uFF09" }),
              f.canMerge && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("option", { value: "manual", children: "\u624B\u52A8\u5408\u5E76\u6587\u672C" })
            ]
          }
        ),
        f.status !== "unavailable" && /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(
          "details",
          {
            onToggle: (e) => {
              if (e.currentTarget.open) void inspect(f.name);
            },
            children: [
              /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("summary", { children: "\u67E5\u770B\u5DEE\u5F02" }),
              detail ? /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)(import_jsx_runtime2.Fragment, { children: [
                /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { children: "\u9996\u4E2A\u5FEB\u7167\u4E0E\u6700\u540E\u5199\u5165\u65F6\u7684\u5DEE\u5F02" }),
                /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("pre", { children: difference(detail.before, detail.after) }),
                /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { children: "\u5DE5\u5177\u5199\u5165\u540E\u4E0E\u5F53\u524D\u7248\u672C\u7684\u5DEE\u5F02" }),
                /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("pre", { children: difference(detail.after, detail.current) })
              ] }) : /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("small", { children: "\u8BFB\u53D6\u4E2D\u2026" })
            ]
          }
        ),
        mode === "undo" && c?.mode === "manual" && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
          "textarea",
          {
            "aria-label": f.name + " \u7684\u5408\u5E76\u7ED3\u679C",
            value: c.text,
            onChange: (e) => choose(f.name, { mode: "manual", text: e.target.value })
          }
        )
      ] }, f.name);
    }) }),
    error && /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("p", { role: "alert", children: error }),
    /* @__PURE__ */ (0, import_jsx_runtime2.jsxs)("footer", { children: [
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)("button", { onClick: close, children: "\u8FD4\u56DE\u7F16\u8F91" }),
      /* @__PURE__ */ (0, import_jsx_runtime2.jsx)(
        "button",
        {
          className: "mw-primary",
          disabled: !ready || !!loading,
          onClick: () => send({ mode, token: plan.token, choices: Object.fromEntries(choices) }),
          children: mode === "keep" ? "\u4FDD\u7559\u6587\u4EF6\u5E76\u53D1\u9001" : "\u786E\u8BA4\u56DE\u9000\u5E76\u53D1\u9001"
        }
      )
    ] })
  ] });
}

// src/client.jsx
var import_jsx_runtime3 = require("react/jsx-runtime");
var empty = { messages: [], hidden: [], markers: [], revision: -1 };
var wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
var modeKey = "dsh-message-workbench.multiline";
var readMultiline = () => localStorage.getItem(modeKey) === "on";
function subscribeMultiline(listener) {
  window.addEventListener(modeKey, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(modeKey, listener);
    window.removeEventListener("storage", listener);
  };
}
function setMultiline(enabled) {
  localStorage.setItem(modeKey, enabled ? "on" : "off");
  window.dispatchEvent(new Event(modeKey));
}
var ime = (e) => e.isComposing || e.nativeEvent?.isComposing || e.keyCode === 229;
var consume = (e) => {
  e.preventDefault();
  e.stopPropagation();
};
function caretAtStart(editor, selection) {
  let node = selection.anchorNode;
  if (selection.anchorOffset !== 0 || !editor.contains(node)) return false;
  while (node !== editor) {
    if (node.previousSibling) return false;
    node = node.parentNode;
  }
  return true;
}
var prefix = "13:input-message";
async function api(id, data, signal) {
  const response = await fetch("api/message-workbench.edit?session=" + encodeURIComponent(id), {
    method: data ? "POST" : "GET",
    signal,
    cache: "no-store",
    ...data ? { headers: { "content-type": "application/json" }, body: JSON.stringify(data) } : {}
  });
  const content = await response.json().catch(() => ({ error: "\u63D2\u4EF6\u670D\u52A1\u672A\u8FDE\u63A5\uFF08HTTP " + response.status + "\uFF09\u3002" }));
  if (!response.ok) throw new Error(content.error);
  return content;
}
function Inline({ edit, change, close, send, mode, waiting }) {
  const [expanded, setExpanded] = (0, import_react3.useState)(false);
  const text = (0, import_react3.useRef)(null);
  const compositionEnded = (0, import_react3.useRef)(-Infinity);
  const canSend = !waiting && !edit.sending && (edit.text.trim() !== "" || edit.item.attachments.length > 0);
  (0, import_react3.useLayoutEffect)(() => {
    const el = text.current;
    if (el) {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }
  }, [expanded]);
  const form = /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("div", { className: "mw-edit", "aria-label": "\u7F16\u8F91\u5DF2\u53D1\u9001\u7684\u6D88\u606F", children: [
    /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
      "textarea",
      {
        ref: text,
        "aria-label": "\u7F16\u8F91\u6D88\u606F\u5185\u5BB9",
        value: edit.text,
        disabled: edit.sending,
        rows: expanded ? 15 : Math.min(8, Math.max(3, edit.text.split("\n").length + 1)),
        onChange: (e) => change({ text: e.target.value, requestId: crypto.randomUUID(), error: "" }),
        onCompositionEnd: () => {
          compositionEnded.current = performance.now();
        },
        onKeyDown: (e) => {
          if (ime(e) || performance.now() - compositionEnded.current < 30) return;
          if (e.key === "Escape") {
            consume(e);
            if (!edit.sending) {
              if (expanded) setExpanded(false);
              else close();
            }
          } else if (e.key === "Enter" && !e.shiftKey && !e.altKey && (e.metaKey || e.ctrlKey || !mode)) {
            consume(e);
            if (!e.repeat && canSend) send();
          }
        }
      }
    ),
    edit.item.attachments.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("small", { children: [
      edit.item.attachments.map((a) => a.name).join(" \xB7 "),
      "\uFF08\u968F\u6D88\u606F\u4FDD\u7559\uFF09"
    ] }),
    edit.later > 0 && /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("small", { children: [
      "\u53D1\u9001\u540E\u5C06\u66FF\u6362\u8FD9\u6761\u6D88\u606F\u548C\u540E\u9762\u7684 ",
      edit.later,
      " \u8F6E\u5BF9\u8BDD\u3002"
    ] }),
    edit.error && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("small", { role: "alert", children: edit.error }),
    /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("footer", { children: [
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
        "button",
        {
          className: "mw-expand",
          onClick: () => setExpanded(!expanded),
          disabled: edit.sending,
          children: expanded ? "\u6536\u8D77" : "\u5C55\u5F00"
        }
      ),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("button", { onClick: close, disabled: edit.sending, children: "\u53D6\u6D88" }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("button", { className: "mw-primary", onClick: () => send(), disabled: !canSend, children: waiting ? "\u505C\u6B62\u4E2D\u2026" : edit.sending ? "\u53D1\u9001\u4E2D\u2026" : "\u53D1\u9001" })
    ] })
  ] });
  return expanded ? /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
    Dialog,
    {
      label: "\u5C55\u5F00\u7F16\u8F91\u6D88\u606F",
      onCancel: () => {
        if (!edit.sending) setExpanded(false);
      },
      children: form
    }
  ) : form;
}
function SessionTools({ id, service, useSession, useInput, inputActions }) {
  const input = useInput((s) => s), running = useSession((s) => s.running), child = useSession((s) => s.subagent);
  const anchor = (0, import_react3.useRef)(null), current = (0, import_react3.useRef)({}), alive = (0, import_react3.useRef)(false), epoch = (0, import_react3.useRef)(0), pendingSubmit = (0, import_react3.useRef)(false);
  const [state, setState] = (0, import_react3.useState)(empty), [edit, setEdit] = (0, import_react3.useState)(null), [mounts, setMounts] = (0, import_react3.useState)([]);
  const [large, setLarge] = (0, import_react3.useState)(false), [menu, setMenu] = (0, import_react3.useState)(false), [image, setImage] = (0, import_react3.useState)(null), [notice, setNotice] = (0, import_react3.useState)("");
  const mode = (0, import_react3.useSyncExternalStore)(subscribeMultiline, readMultiline);
  current.current = { input, state, running, edit, mode, large };
  const root = () => anchor.current?.closest("[data-conversation-content]");
  const card = () => anchor.current?.closest("[data-composer-card]");
  const refresh = (0, import_react3.useCallback)(async () => {
    const token = ++epoch.current;
    const result = await api(id);
    if (alive.current && epoch.current === token) setState(result);
    return result;
  }, [id]);
  (0, import_react3.useEffect)(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      epoch.current++;
    };
  }, []);
  (0, import_react3.useEffect)(() => {
    if (child) return;
    let live = true;
    refresh().then((result) => {
      if (!live || running) return;
      setEdit(
        (old) => old?.stopping ? { ...old, revision: result.revision, stopping: false } : old
      );
    }).catch((e) => {
      if (live) setNotice(e.message);
    });
    return () => {
      live = false;
    };
  }, [refresh, running, child]);
  (0, import_react3.useLayoutEffect)(() => {
    const host = root();
    if (!host || child) return;
    const rowSelector = '[data-chat-flow-kind="user"][data-chat-node-key]';
    const barSelector = '[data-clock="start"]';
    const layoutSelector = rowSelector + ", " + barSelector;
    let mounted = [];
    let frame = 0;
    function scan() {
      frame = 0;
      const next = [];
      for (const row of host.querySelectorAll(rowSelector)) {
        const key = row.dataset.chatNodeKey;
        if (!key.startsWith(prefix)) continue;
        const bar = row.querySelector(barSelector);
        const copy = bar?.querySelector("button:not([data-mw-edit-action])");
        if (copy)
          next.push({ id: key.slice(prefix.length), row, bar, actionClass: copy.className });
      }
      if (next.length === mounted.length && next.every(
        (m, i) => m.bar === mounted[i].bar && m.id === mounted[i].id && m.actionClass === mounted[i].actionClass && m.row === mounted[i].row
      ))
        return;
      mounted = next;
      setMounts(next);
      if (next.some((m) => !current.current.state.messages.some((item) => item.id === m.id)))
        refresh().catch(() => {
        });
    }
    scan();
    const observer = new MutationObserver((records) => {
      if (!frame && records.some(
        (r) => r.type === "attributes" || r.target.matches?.(barSelector) || [...r.addedNodes, ...r.removedNodes].some(
          (n) => n.nodeType === 1 && (n.matches(layoutSelector) || n.querySelector(layoutSelector))
        )
      ))
        frame = requestAnimationFrame(scan);
    });
    observer.observe(host, {
      childList: true,
      subtree: true,
      attributeFilter: ["data-chat-node-key", "data-chat-flow-kind", "data-clock"]
    });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [id, child, refresh]);
  (0, import_react3.useEffect)(() => {
    const el = card();
    if (!el || !large) return;
    el.setAttribute("popover", "manual");
    try {
      el.showPopover();
    } catch {
    }
    el.classList.add("mw-large");
    el.querySelector("[data-composer-input]")?.focus();
    const close = (e) => {
      if (e.key === "Escape" && !ime(e) && !document.querySelector("dialog[open]")) {
        consume(e);
        setLarge(false);
      }
    };
    el.addEventListener("keydown", close, true);
    return () => {
      el.removeEventListener("keydown", close, true);
      el.classList.remove("mw-large");
      if (el.matches(":popover-open")) el.hidePopover();
      el.removeAttribute("popover");
      el.querySelector("[data-composer-input]")?.focus();
    };
  }, [large]);
  (0, import_react3.useEffect)(() => {
    const el = card();
    if (!el) return;
    let composedAt = -Infinity;
    let recall = null;
    const leaveHistory = () => {
      recall = null;
    };
    const ended = () => {
      composedAt = performance.now();
    };
    const onKey = (e) => {
      const { input: input2, state: state2, mode: mode2 } = current.current;
      const editor2 = e.target.closest?.("[data-composer-input]");
      const arrow = e.key === "ArrowUp" || e.key === "ArrowDown";
      const modified = e.metaKey || e.ctrlKey || e.altKey || e.shiftKey;
      if (!arrow || modified) leaveHistory();
      if (!editor2 || ime(e) || performance.now() - composedAt < 30 || input2.phase !== "plain" || el.querySelector('[aria-expanded="true"], [role="listbox"]') || e.target.closest("[data-composer-composing]"))
        return;
      if (arrow && !modified) {
        const selection = editor2.ownerDocument.getSelection();
        if (!selection?.isCollapsed || input2.attachmentIds.length || input2.occurrences?.length || editor2.querySelector("[data-composer-quote]")) {
          leaveHistory();
          return;
        }
        const messages = state2.messages.filter((m) => m.text.trim());
        if (!messages.length) return;
        let index = recall ? messages.findIndex((m) => m.id === recall.id) : -1;
        if (index < 0 || messages[index].text !== input2.draft) {
          leaveHistory();
          if (e.key === "ArrowDown" || input2.draft && !caretAtStart(editor2, selection)) return;
          index = messages.length;
        }
        consume(e);
        if (index === 0 && e.key === "ArrowUp") return;
        const next = messages[index + (e.key === "ArrowUp" ? -1 : 1)];
        const draft = recall?.draft ?? input2.draft;
        recall = next ? { id: next.id, draft } : null;
        inputActions.setDraft(next?.text ?? draft);
        inputActions.persistDraft();
        return;
      }
      if (e.key !== "Enter" || e.altKey || e.shiftKey || !mode2) return;
      if (e.metaKey || e.ctrlKey) {
        consume(e);
        if (input2.draft.trim() || input2.attachmentIds.length) inputActions.submit();
      } else {
        consume(e);
        const handled = !e.target.dispatchEvent(
          new InputEvent("beforeinput", {
            inputType: "insertLineBreak",
            bubbles: true,
            cancelable: true
          })
        );
        if (!handled) document.execCommand("insertLineBreak");
      }
    };
    el.addEventListener("keydown", onKey, true);
    el.addEventListener("beforeinput", leaveHistory, true);
    el.addEventListener("pointerdown", leaveHistory, true);
    el.addEventListener("compositionstart", leaveHistory, true);
    el.addEventListener("compositionend", ended, true);
    return () => {
      el.removeEventListener("keydown", onKey, true);
      el.removeEventListener("beforeinput", leaveHistory, true);
      el.removeEventListener("pointerdown", leaveHistory, true);
      el.removeEventListener("compositionstart", leaveHistory, true);
      el.removeEventListener("compositionend", ended, true);
    };
  }, [inputActions]);
  async function open(item) {
    try {
      setNotice("");
      const stopping = current.current.running === true;
      if (stopping) {
        const stop = [...card().querySelectorAll("button[aria-label]")].find(
          (b) => !b.disabled && /停止|中断|stop|interrupt/i.test(b.getAttribute("aria-label"))
        );
        if (!stop) throw new Error("\u8BF7\u5148\u7528 DSH \u7684\u505C\u6B62\u6309\u94AE\u7ED3\u675F\u5F53\u524D\u56DE\u590D\u3002");
        stop.click();
      }
      const fresh = await refresh();
      if (!alive.current) return;
      const target = fresh.messages.find((m) => m.id === item.id);
      if (!target?.editable) throw new Error("\u5F53\u524D\u6D88\u606F\u5DF2\u7ECF\u8FC7\u671F\u6216\u88AB\u538B\u7F29\u3002");
      setEdit({
        item: target,
        text: target.text,
        requestId: crypto.randomUUID(),
        revision: fresh.revision,
        later: fresh.messages.filter((m) => m.turn > target.turn).length,
        stopping: stopping && current.current.running === true
      });
    } catch (e) {
      if (alive.current) setNotice(e.message);
    }
  }
  const change = (patch) => setEdit((value) => value && { ...value, ...patch });
  const preview = (item, detail) => api(id, {
    action: "preview",
    target: item.item.id,
    text: item.text,
    revision: item.revision,
    requestId: item.requestId,
    detail
  });
  async function send(selection) {
    const item = current.current.edit;
    if (!item || pendingSubmit.current || current.current.running || item.stopping) return;
    pendingSubmit.current = true;
    change({ sending: true, error: "" });
    try {
      let receipt;
      if (!selection) {
        const plan = await preview(item);
        if (!alive.current) return;
        if (plan.submitted) receipt = { id: plan.submitted };
        else if (plan.files.length || plan.warnings.length) {
          change({ plan, sending: false });
          return;
        }
        selection = { mode: "undo", token: plan.token, choices: {} };
      }
      change({ plan: null });
      receipt ??= await api(id, {
        files: selection,
        target: item.item.id,
        text: item.text,
        revision: item.revision,
        requestId: item.requestId
      });
      for (let i = 0; i < 45 && alive.current; i++) {
        const result = await refresh();
        if (result.messages.some((m) => m.id === receipt.id && !m.pendingOnly)) {
          setEdit(null);
          return;
        }
        if (i >= 4 && result.running === false && result.messages.some((m) => m.id === item.item.id)) {
          change({ revision: result.revision, requestId: crypto.randomUUID() });
          throw new Error(
            result.fileFailure?.request === item.requestId ? result.fileFailure.error : "\u8FD9\u4E00\u8F6E\u5728\u6A21\u578B\u63A5\u6536\u524D\u7ED3\u675F\u4E86\uFF0C\u53EF\u4EE5\u91CD\u65B0\u53D1\u9001\u3002"
          );
        }
        await wait(200);
      }
      throw new Error("DSH \u5C1A\u672A\u786E\u8BA4\u65B0\u6D88\u606F\uFF0C\u8BF7\u68C0\u67E5\u4F1A\u8BDD\u548C\u6A21\u578B\u72B6\u6001\u3002");
    } catch (e) {
      if (alive.current) change({ error: e.message, sending: false });
    } finally {
      pendingSubmit.current = false;
    }
  }
  async function replaceImage(old, file) {
    const [next] = service.createDrafts(id, [file], true);
    try {
      for (let i = 0; i < 300; i++) {
        const upload = service.fileUploads.getSnapshot()[next.id];
        if (!alive.current || !upload) throw new Error("\u5DF2\u79BB\u5F00\u8FD9\u4E2A\u4F1A\u8BDD\u3002");
        if (upload.status === "error") throw new Error(upload.message || "\u4E0A\u4F20\u5931\u8D25\u3002");
        if (upload.status === "ready") break;
        if (i === 299) throw new Error("\u6279\u6CE8\u56FE\u4E0A\u4F20\u8D85\u65F6\u3002");
        await wait(200);
      }
      const latest = current.current.input;
      if (latest.phase !== "plain" || !latest.attachmentIds.includes(old.id) || !inputActions.addAttachments([next.id]))
        throw new Error("\u8349\u7A3F\u5DF2\u66F4\u65B0\uFF0C\u8BF7\u91CD\u65B0\u9009\u62E9\u56FE\u7247\u3002");
      const tail = latest.attachmentIds.slice(latest.attachmentIds.indexOf(old.id) + 1);
      inputActions.removeAttachment(old.id);
      for (const id2 of tail) inputActions.removeAttachment(id2);
      inputActions.addAttachments(tail);
      service.releaseDraftAttachment(old.id);
    } catch (e) {
      service.releaseDraftAttachment(next.id);
      throw e;
    }
  }
  if (child) return null;
  const images = service.resolveDraftAttachments(input.attachmentIds).filter((a) => a.kind === "image");
  const byId = new Map(state.messages.map((m) => [m.id, m]));
  const editing = edit && mounts.find((m) => m.id === edit.item.id);
  const scope = '[data-conversation-session="' + CSS.escape(id) + '"] ';
  const markerRules = (state.markers ?? []).map(
    (id2) => scope + '[data-chat-node-key="17:developer-message' + CSS.escape(id2) + '"]{display:none!important}'
  ).join("\n");
  const editor = edit && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
    Inline,
    {
      edit,
      change,
      close: () => setEdit(null),
      send,
      mode,
      waiting: edit.stopping
    }
  );
  return /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("span", { ref: anchor, className: "mw-tools", children: [
    /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(HiddenTurns, { root: root(), ranges: state.hidden }),
    edit?.plan && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
      FileReview,
      {
        plan: edit.plan,
        load: (name) => preview(edit, name),
        close: () => change({ plan: null }),
        send
      }
    ),
    markerRules && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("style", { children: markerRules }),
    editing && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("style", { children: scope + '[data-chat-node-key="' + CSS.escape(editing.row.dataset.chatNodeKey) + '"] [data-message-bubble]{display:none}' }),
    mounts.map((m) => {
      const item = byId.get(m.id);
      if (!item?.editable) return null;
      if (edit?.item.id === m.id)
        return (0, import_react_dom2.createPortal)(/* @__PURE__ */ (0, import_jsx_runtime3.jsx)("div", { className: "mw-mount", children: editor }), m.row, m.id);
      const label = running ? "\u505C\u6B62\u5E76\u7F16\u8F91" : "\u7F16\u8F91\u5E76\u91CD\u53D1";
      return (0, import_react_dom2.createPortal)(
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(import_dsh_client_ui_primitives.Tooltip, { label, side: "bottom", children: /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
          "button",
          {
            type: "button",
            className: m.actionClass,
            "data-mw-edit-action": "",
            "aria-label": label,
            onClick: () => open(item),
            children: /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(import_dsh_client_ui_primitives.IconEditOutlineRegular, {})
          }
        ) }),
        m.bar,
        m.id
      );
    }),
    edit && !editing && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
      Dialog,
      {
        label: "\u7F16\u8F91\u6D88\u606F",
        onCancel: () => {
          if (!edit.sending) setEdit(null);
        },
        children: editor
      }
    ),
    state.messages.at(-1)?.pendingOnly && !running && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("button", { onClick: () => open(state.messages.at(-1)), children: "\u7F16\u8F91\u521A\u505C\u6B62\u7684\u6D88\u606F" }),
    /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
      "button",
      {
        type: "button",
        className: "mw-tool",
        "aria-label": large ? "\u6536\u8D77\u8F93\u5165\u6846" : "\u5C55\u5F00\u8F93\u5165\u6846",
        title: large ? "\u6536\u8D77\u8F93\u5165\u6846" : "\u5C55\u5F00\u8F93\u5165\u6846",
        onClick: () => setLarge(!large),
        children: large ? "\u2199" : "\u2922"
      }
    ),
    /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
      "button",
      {
        type: "button",
        className: "mw-tool",
        "aria-label": "\u6D88\u606F\u7F16\u8F91\u9009\u9879",
        title: "\u6D88\u606F\u7F16\u8F91\u9009\u9879",
        onClick: () => setMenu(true),
        children: "\xB7\xB7\xB7"
      }
    ),
    menu && /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)(Dialog, { label: "\u6D88\u606F\u7F16\u8F91\u9009\u9879", className: "mw-settings", onCancel: () => setMenu(false), children: [
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("header", { children: /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("strong", { children: "\u6D88\u606F\u7F16\u8F91" }) }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("label", { children: [
        /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
          "input",
          {
            type: "checkbox",
            checked: mode,
            onChange: (e) => setMultiline(e.target.checked)
          }
        ),
        " ",
        "Enter \u6362\u884C\uFF0C\u2318 / Ctrl + Enter \u53D1\u9001"
      ] }),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("p", { children: "\u5728\u7A7A\u8F93\u5165\u6846\u6216\u8349\u7A3F\u5F00\u5934\u6309 \u2191\uFF0C\u9010\u6761\u7FFB\u770B\u672C\u4F1A\u8BDD\u53D1\u8FC7\u7684\u6D88\u606F\u3002\u6309 \u2193 \u5F80\u56DE\u7FFB\uFF0C\u5230\u6700\u65B0\u4E00\u6761\u540E\u518D\u6309\u4E00\u6B21\u56DE\u5230\u8349\u7A3F\u3002" }),
      images.map((a) => /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)(
        "button",
        {
          onClick: () => {
            setMenu(false);
            setImage(a);
          },
          children: [
            "\u6279\u6CE8 ",
            a.file.name
          ]
        },
        a.id
      )),
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("footer", { children: /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("button", { onClick: () => setMenu(false), children: "\u5B8C\u6210" }) })
    ] }),
    images.length > 0 && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(
      "button",
      {
        type: "button",
        className: "mw-tool",
        "aria-label": "\u6279\u6CE8\u56FE\u7247",
        title: "\u6279\u6CE8\u56FE\u7247",
        onClick: () => images.length === 1 ? setImage(images[0]) : setMenu(true),
        children: "\u6807\u6CE8"
      }
    ),
    image && /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(Annotation, { attachment: image, onApply: replaceImage, onClose: () => setImage(null) }),
    notice && /* @__PURE__ */ (0, import_jsx_runtime3.jsxs)("span", { className: "mw-notice", role: "status", children: [
      notice,
      " ",
      /* @__PURE__ */ (0, import_jsx_runtime3.jsx)("button", { "aria-label": "\u5173\u95ED\u63D0\u793A", onClick: () => setNotice(""), children: "\xD7" })
    ] })
  ] });
}
function HiddenTurns({ root, ranges }) {
  (0, import_react3.useLayoutEffect)(() => {
    if (!root || !ranges.length) return;
    const update = (el) => {
      if (el.matches("[data-chat-turn]")) {
        const turn = Number(el.dataset.chatTurn);
        el.toggleAttribute(
          "data-mw-hidden",
          ranges.some(([a, b]) => turn >= a && turn <= b)
        );
      }
    };
    const scan = (el) => {
      if (el.nodeType === 1) {
        update(el);
        el.querySelectorAll("[data-chat-turn]").forEach(update);
      }
    };
    scan(root);
    const observer = new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === "attributes") update(r.target);
        else r.addedNodes.forEach(scan);
      }
    });
    observer.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-chat-turn"]
    });
    return () => {
      observer.disconnect();
      root.querySelectorAll("[data-mw-hidden]").forEach((el) => el.removeAttribute("data-mw-hidden"));
    };
  }, [root, ranges]);
  return null;
}
var inject = ["slots", "conversation"];
function apply(ctx) {
  const style = document.createElement("style");
  style.textContent = ".mw-tools,\n.mw-edit footer,\n.mw-dialog footer,\n.mw-dialog header,\n.mw-notes label {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n}\n.mw-tools {\n  display: inline-flex;\n}\n.mw-tools button,\n.mw-mount button,\n.mw-dialog button {\n  font: inherit;\n  color: inherit;\n  cursor: pointer;\n}\n.mw-tool,\n.mw-expand {\n  background: transparent;\n  border: 0;\n  border-radius: 6px;\n  padding: 4px 6px;\n}\n.mw-tool {\n  line-height: 1;\n  font-size: 16px !important;\n}\n.mw-tool:hover {\n  background: color-mix(in srgb, currentColor 12%, transparent);\n}\n.mw-mount {\n  display: flex;\n  justify-content: flex-end;\n  width: 100%;\n}\n.mw-edit,\n.mw-dialog {\n  font: inherit;\n  color: var(--dsw-alias-label-primary, CanvasText);\n  background: var(--dsw-specific-input-major, Canvas);\n  color-scheme: inherit;\n}\n.mw-edit {\n  width: min(100%, 760px);\n  box-sizing: border-box;\n  border: 1px solid color-mix(in srgb, currentColor 18%, transparent);\n  background: color-mix(in srgb, currentColor 5%, var(--dsw-specific-input-major, Canvas));\n  border-radius: 16px;\n  padding: 12px;\n  display: grid;\n  gap: 8px;\n}\n.mw-edit textarea {\n  width: 100%;\n  box-sizing: border-box;\n  resize: vertical;\n  min-height: 68px;\n  font: inherit;\n  color: inherit;\n  background: transparent;\n  border: 0;\n  outline: none;\n  line-height: 1.55;\n}\n.mw-edit footer,\n.mw-dialog footer {\n  justify-content: flex-end;\n}\n.mw-edit footer button,\n.mw-dialog button {\n  font: inherit;\n  color: inherit;\n  background: transparent;\n  border: 1px solid color-mix(in srgb, currentColor 22%, transparent);\n  border-radius: 8px;\n  padding: 5px 11px;\n}\n.mw-edit footer .mw-expand {\n  margin-inline-end: auto;\n  border: 0;\n}\n.mw-edit footer .mw-primary,\n.mw-dialog .mw-primary {\n  color: Canvas;\n  background: CanvasText;\n}\n.mw-dialog button:disabled,\n.mw-edit button:disabled {\n  opacity: 0.5;\n  cursor: default;\n}\n.mw-edit small,\n.mw-dialog p,\n.mw-dialog header span {\n  font-size: 12px;\n  opacity: 0.8;\n}\n.mw-edit [role='alert'],\n.mw-dialog [role='alert'] {\n  color: #cb414b;\n  opacity: 1;\n}\n.mw-dialog {\n  border: 1px solid color-mix(in srgb, currentColor 20%, transparent);\n  border-radius: 16px;\n  padding: 18px;\n  width: min(800px, 90vw);\n  max-height: 86dvh;\n  overflow: auto;\n  box-sizing: border-box;\n  box-shadow: 0 14px 64px #0004;\n}\n.mw-dialog::backdrop,\n.mw-large::backdrop {\n  background: #151a2480;\n}\n.mw-dialog header {\n  justify-content: space-between;\n}\n.mw-dialog footer {\n  margin-top: 12px;\n}\n.mw-dialog .mw-edit {\n  width: 100%;\n}\n.mw-dialog textarea {\n  min-height: 40vh;\n}\n.mw-settings {\n  max-width: 420px;\n}\n.mw-settings label {\n  display: flex;\n  gap: 6px;\n  align-items: center;\n  margin: 14px 0;\n}\n.mw-image-scroll {\n  max-height: 51dvh;\n  overflow: auto;\n  text-align: center;\n}\n.mw-image {\n  display: inline-block;\n  max-width: 100%;\n  line-height: 0;\n  position: relative;\n  cursor: crosshair;\n  touch-action: none;\n  user-select: none;\n}\n.mw-image img {\n  display: block;\n  max-width: 100%;\n  max-height: 50dvh;\n}\n.mw-region {\n  position: absolute;\n  box-sizing: border-box;\n  border: 2px solid #ef3144;\n  pointer-events: none;\n}\n.mw-region b {\n  position: absolute;\n  left: -2px;\n  top: -2px;\n  background: #b5142b;\n  color: white;\n  padding: 2px 4px;\n  font: 700 12px/1.2 sans-serif;\n}\n.mw-notes {\n  display: grid;\n  gap: 5px;\n  margin-top: 10px;\n}\n.mw-notes input {\n  flex: 1;\n  min-width: 0;\n  font: inherit;\n  background: transparent;\n  color: inherit;\n  border: 1px solid color-mix(in srgb, currentColor 25%, transparent);\n  border-radius: 6px;\n  padding: 5px;\n}\n.mw-notes b {\n  color: #c52b3d;\n}\n.mw-large[data-composer-card] {\n  position: fixed !important;\n  inset: 8dvh 6vw auto !important;\n  margin: auto !important;\n  width: min(88vw, 1000px) !important;\n  height: 76dvh !important;\n  max-width: 88vw !important;\n  max-height: none !important;\n  z-index: 1000;\n  display: flex;\n  flex-direction: column;\n  box-sizing: border-box;\n  background-color: var(--dsw-specific-input-major, Canvas);\n}\n.mw-large [data-input-scroll] {\n  flex: 1;\n  max-height: none !important;\n}\n.mw-large [data-composer-input] {\n  min-height: 45vh;\n}\n[data-mw-hidden] {\n  display: none !important;\n}\n.mw-notice {\n  font-size: 12px;\n  position: absolute;\n  bottom: 100%;\n  background: Canvas;\n  color: CanvasText;\n  padding: 6px 10px;\n  border-radius: 6px;\n}\n.mw-files fieldset {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 12px;\n  margin-block: 16px;\n  border: 0;\n  padding: 0;\n}\n.mw-files legend {\n  font-size: 13px;\n  margin-bottom: 6px;\n}\n.mw-files ul {\n  list-style: none;\n  padding: 0;\n  max-height: 56vh;\n  overflow: auto;\n}\n.mw-files li {\n  display: grid;\n  gap: 7px;\n  padding: 12px 0;\n  border-top: 1px solid var(--dsw-alias-border-l2, GrayText);\n}\n.mw-files li strong {\n  overflow-wrap: anywhere;\n}\n.mw-files li small {\n  color: var(--dsw-alias-label-secondary, inherit);\n}\n.mw-files select {\n  justify-self: start;\n  max-width: 100%;\n}\n.mw-files summary {\n  cursor: pointer;\n}\n.mw-files pre,\n.mw-files textarea {\n  font:\n    13px/1.45 ui-monospace,\n    monospace;\n  max-height: 190px;\n  overflow: auto;\n  white-space: pre-wrap;\n  overflow-wrap: anywhere;\n}\n.mw-files textarea {\n  width: 100%;\n  min-height: 110px;\n  box-sizing: border-box;\n}\n";
  document.head.append(style);
  ctx.on("dispose", () => style.remove());
  ctx.slots.inject(
    "conversation.input.left",
    () => ctx.slots.register(
      {
        name: "conversation.input.left",
        id: "message-workbench",
        order: 90,
        inject: (id) => ({ id, service: ctx.conversation })
      },
      (props) => /* @__PURE__ */ (0, import_jsx_runtime3.jsx)(SessionTools, { ...props }, props.id)
    )
  );
}

return module.exports;
} });
