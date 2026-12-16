import React, { useEffect, useRef, useState } from 'react';
import { Eraser, PenTool, Trash2 } from 'lucide-react';
import { getMeetingSocket } from '@/services/socket';
import { Button } from '@/components/ui/button';

export function ScreenAnnotationOverlay({ meetingCode, enabled, onClose }) {
  const canvasRef = useRef(null);
  const [drawing, setDrawing] = useState(false);
  const [color, setColor] = useState('#EF4444');
  const [strokes, setStrokes] = useState([]);
  const currentPointsRef = useRef([]);

  useEffect(() => {
    const socket = getMeetingSocket();
    if (!socket) return;
    const onAnnotation = (payload) => {
      if (payload.action === 'clear') {
        setStrokes([]);
      } else if (payload.stroke) {
        setStrokes((prev) => [...prev.slice(-100), payload.stroke]);
      }
    };
    socket.on('screenshare:annotation', onAnnotation);
    return () => socket.off('screenshare:annotation', onAnnotation);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (canvas.width !== rect.width || canvas.height !== rect.height) {
      canvas.width = rect.width;
      canvas.height = rect.height;
    }
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    for (const stroke of strokes) {
      if (!stroke.points?.length) continue;
      ctx.strokeStyle = stroke.color || '#EF4444';
      ctx.lineWidth = stroke.width || 3;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      stroke.points.forEach((pt, idx) => {
        const x = pt.x * canvas.width;
        const y = pt.y * canvas.height;
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
    }
  }, [strokes]);

  const toNormalized = (e) => {
    const rect = canvasRef.current.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) / Math.max(1, rect.width),
      y: (e.clientY - rect.top) / Math.max(1, rect.height),
    };
  };

  const handlePointerDown = (e) => {
    if (!enabled) return;
    setDrawing(true);
    currentPointsRef.current = [toNormalized(e)];
  };

  const handlePointerMove = (e) => {
    if (!enabled || !drawing) return;
    currentPointsRef.current.push(toNormalized(e));
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    const pts = currentPointsRef.current;
    if (pts.length >= 2) {
      const a = pts[pts.length - 2];
      const b = pts[pts.length - 1];
      ctx.strokeStyle = color;
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(a.x * canvas.width, a.y * canvas.height);
      ctx.lineTo(b.x * canvas.width, b.y * canvas.height);
      ctx.stroke();
    }
  };

  const handlePointerUp = () => {
    if (!enabled || !drawing) return;
    setDrawing(false);
    const pts = currentPointsRef.current;
    if (pts.length > 1) {
      const stroke = { color, width: 3, points: pts };
      setStrokes((prev) => [...prev.slice(-100), stroke]);
      getMeetingSocket()?.emit('screenshare:annotation', { meetingCode, stroke });
    }
    currentPointsRef.current = [];
  };

  const handleClear = () => {
    setStrokes([]);
    getMeetingSocket()?.emit('screenshare:annotation', { meetingCode, action: 'clear' });
  };

  return (
    <>
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
        className={`absolute inset-0 h-full w-full ${
          enabled ? 'cursor-crosshair pointer-events-auto z-10' : 'pointer-events-none z-10'
        }`}
      />
      {enabled && (
        <div className="absolute right-3 top-3 z-20 flex items-center gap-1.5 rounded-full border border-white/20 bg-black/75 px-3 py-1.5 text-white backdrop-blur-md shadow-md">
          <PenTool className="h-3.5 w-3.5 text-sky-400" />
          {['#EF4444', '#F59E0B', '#22C55E', '#3B82F6'].map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setColor(c)}
              className={`h-4 w-4 rounded-full cursor-pointer ${
                color === c ? 'ring-2 ring-white scale-110' : ''
              }`}
              style={{ backgroundColor: c }}
              aria-label={`Select color ${c}`}
            />
          ))}
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={handleClear}
            className="text-white hover:bg-white/20 h-7 w-7"
            title="Clear annotations"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={onClose}
            className="text-white hover:bg-white/20 h-7 px-2 text-xs"
          >
            <Eraser className="h-3.5 w-3.5 mr-1" />
            Done
          </Button>
        </div>
      )}
    </>
  );
}
