import React from 'react';
import { useSelector } from 'react-redux';
import { AnimatePresence, motion } from 'framer-motion';

export function ReactionsOverlay() {
  const reactions = useSelector((s) => s.meeting.reactions);

  return (
    <div className="pointer-events-none fixed bottom-24 left-6 z-30 flex flex-col-reverse gap-2">
      <AnimatePresence>
        {reactions.map((r) => (
          <motion.div
            key={r.id}
            initial={{ opacity: 0, y: 24, scale: 0.7 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -48, scale: 0.9 }}
            transition={{ duration: 0.4 }}
            className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-black/70 px-3 py-1.5 text-white shadow-md backdrop-blur-sm"
          >
            <span className="text-xl leading-none">{r.emoji}</span>
            <span className="text-xs font-medium">{r.senderName}</span>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
