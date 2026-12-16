import React, { useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import {
  ArrowUpRight,
  Circle,
  Download,
  Eraser,
  Highlighter,
  Minus,
  Pen,
  Redo2,
  Square,
  Trash2,
  Type,
  Undo2,
} from 'lucide-react';
import { toast } from 'sonner';
import { emitWithAck } from '@/services/socket';
import { applyWhiteboardOp } from '@/store/meetingSlice';
import { Button } from '@/components/ui/button';

const TOOLS = [
  { id: 'pen', label: 'Pen', icon: Pen },
  { id: 'highlighter', label: 'Highlight', icon: Highlighter },
  { id: 'rect', label: 'Rectangle', icon: Square },
  { id: 'circle', label: 'Circle', icon: Circle },
  { id: 'line', label: 'Line', icon: Minus },
  { id: 'arrow', label: 'Arrow', icon: ArrowUpRight },
  { id: 'text', label: 'Text', icon: Type },
];

const COLORS = ['#0F172A', '#2563EB', '#DC2626', '#16A34A', '#D97706', '#7C3AED'];

export function WhiteboardCanvas({ meetingCode, isModerator, canEdit }) {
  const dispatch = useDispatch();
  const elements = useSelector((s) => s.meeting.whiteboard.elements);

  const canvasRef = useRef(null);
  const [tool, setTool] = useState('pen');
  const [color, setColor] = useState('#2563EB');
  const [strokeWidth, setStrokeWidth] = useState(3);
  const [draft, setDraft] = useState(null);
  const [redoStack, setRedoStack] = useState([]);

  const drawElement = (ctx, el, w, h) => {
    ctx.save();
    ctx.strokeStyle = el.color || '#2563EB';
    ctx.fillStyle = el.color || '#2563EB';
    ctx.lineWidth = el.strokeWidth || 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (el.type === 'highlighter') {
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = (el.strokeWidth || 3) * 4;
    }

    if (el.type === 'pen' || el.type === 'highlighter') {
      if (!el.points?.length) {
        ctx.restore();
        return;
      }
      ctx.beginPath();
      el.points.forEach((pt, idx) => {
        if (idx === 0) ctx.moveTo(pt.x * w, pt.y * h);
        else ctx.lineTo(pt.x * w, pt.y * h);
      });
      ctx.stroke();
    } else if (el.type === 'rect') {
      ctx.strokeRect(el.x * w, el.y * h, el.width * w, el.height * h);
    } else if (el.type === 'circle') {
      const cx = (el.x + el.width / 2) * w;
      const cy = (el.y + el.height / 2) * h;
      const rx = Math.abs(el.width * w) / 2;
      const ry = Math.abs(el.height * h) / 2;
      ctx.beginPath();
      ctx.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (el.type === 'line' || el.type === 'arrow') {
      const x1 = el.x * w;
      const y1 = el.y * h;
      const x2 = (el.x + el.width) * w;
      const y2 = (el.y + el.height) * h;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      if (el.type === 'arrow') {
        const angle = Math.atan2(y2 - y1, x2 - x1);
        const len = 12;
        ctx.beginPath();
        ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - len * Math.cos(angle - Math.PI / 6), y2 - len * Math.sin(angle - Math.PI / 6));
        ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - len * Math.cos(angle + Math.PI / 6), y2 - len * Math.sin(angle + Math.PI / 6));
        ctx.stroke();
      }
    } else if (el.type === 'text' && el.text) {
      ctx.font = '600 15px Inter, sans-serif';
      ctx.fillText(el.text, el.x * w, el.y * h);
    }

    ctx.restore();
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (const el of elements) {
      drawElement(ctx, el, canvas.width, canvas.height);
    }
    if (draft) {
      drawElement(ctx, draft, canvas.width, canvas.height);
    }
  }, [elements, draft]);

  const toNorm = (e) => {
    const rect = canvasRef.current.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) / Math.max(1, rect.width),
      y: (e.clientY - rect.top) / Math.max(1, rect.height),
    };
  };

  const commitElement = async (el) => {
    dispatch(applyWhiteboardOp({ op: 'add', element: el }));
    setRedoStack([]);
    try {
      await emitWithAck('whiteboard:op', { meetingCode, op: 'add', element: el });
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handlePointerDown = async (e) => {
    if (!canEdit) return;
    const pt = toNorm(e);
    const id = `wb-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    if (tool === 'text') {
      const value = window.prompt('Enter text label:');
      if (value?.trim()) {
        await commitElement({
          id,
          type: 'text',
          color,
          strokeWidth,
          x: pt.x,
          y: pt.y,
          text: value.trim(),
        });
      }
      return;
    }

    if (tool === 'pen' || tool === 'highlighter') {
      setDraft({ id, type: tool, color, strokeWidth, points: [pt] });
    } else {
      setDraft({ id, type: tool, color, strokeWidth, x: pt.x, y: pt.y, width: 0, height: 0 });
    }
  };

  const handlePointerMove = (e) => {
    if (!draft) return;
    const pt = toNorm(e);
    if (draft.type === 'pen' || draft.type === 'highlighter') {
      setDraft((d) => ({ ...d, points: [...d.points, pt] }));
    } else {
      setDraft((d) => ({ ...d, width: pt.x - d.x, height: pt.y - d.y }));
    }
  };

  const handlePointerUp = async () => {
    if (!draft) return;
    const finalized = draft;
    setDraft(null);
    await commitElement(finalized);
  };

  const handleUndo = async () => {
    if (!elements.length) return;
    const last = elements[elements.length - 1];
    setRedoStack((s) => [...s, last]);
    try {
      await emitWithAck('whiteboard:op', { meetingCode, op: 'undo' });
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleRedo = async () => {
    if (!redoStack.length) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((s) => s.slice(0, -1));
    try {
      await emitWithAck('whiteboard:op', { meetingCode, op: 'redo', element: next });
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleClear = async () => {
    try {
      await emitWithAck('whiteboard:op', { meetingCode, op: 'clear' });
      setRedoStack([]);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const handleExport = () => {
    const url = canvasRef.current.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `meridian-whiteboard-${meetingCode}.png`;
    a.click();
  };

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-1 rounded-xl bg-[var(--bg-surface-subtle)] p-1.5">
        {TOOLS.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              disabled={!canEdit}
              onClick={() => setTool(t.id)}
              title={t.label}
              className={`flex h-7 w-7 items-center justify-center rounded-lg cursor-pointer transition-colors ${
                tool === t.id
                  ? 'bg-[var(--accent-primary)] text-white'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
            </button>
          );
        })}

        <div className="mx-1 h-4 w-px bg-[var(--border-strong)]" />

        {COLORS.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setColor(c)}
            className={`h-4 w-4 rounded-full cursor-pointer ${
              color === c ? 'ring-2 ring-[var(--accent-primary)] ring-offset-1' : ''
            }`}
            style={{ backgroundColor: c }}
            aria-label={`Color ${c}`}
          />
        ))}

        <div className="ml-auto flex items-center gap-1">
          <Button size="icon-sm" variant="ghost" onClick={handleUndo} title="Undo" disabled={!canEdit}>
            <Undo2 className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={handleRedo}
            title="Redo"
            disabled={!canEdit || redoStack.length === 0}
          >
            <Redo2 className="h-3.5 w-3.5" />
          </Button>
          {isModerator && (
            <Button size="icon-sm" variant="ghost" onClick={handleClear} title="Clear board">
              <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" />
            </Button>
          )}
          <Button size="icon-sm" variant="ghost" onClick={handleExport} title="Export PNG">
            <Download className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
        <span>{canEdit ? 'Shared collaborative canvas' : 'View-only (Host restricted)'}</span>
        <label className="flex items-center gap-1.5">
          Stroke
          <input
            type="range"
            min={1}
            max={10}
            value={strokeWidth}
            onChange={(e) => setStrokeWidth(Number(e.target.value))}
            className="w-16"
          />
        </label>
      </div>

      <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-white">
        <canvas
          ref={canvasRef}
          width={640}
          height={420}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
          className={`w-full aspect-[4/3] touch-none ${canEdit ? 'cursor-crosshair' : 'cursor-default'}`}
        />
      </div>
    </div>
  );
}
