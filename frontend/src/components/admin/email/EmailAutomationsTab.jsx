import React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { adminApi } from '@/api/endpoints';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Card } from '@/components/ui/surfaces';

export function EmailAutomationsTab({ rules = [] }) {
  const queryClient = useQueryClient();

  return (
    <div className="space-y-3">
      {rules.map((rule) => (
        <Card key={rule.key} className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div>
            <div className="font-semibold text-sm">{rule.name}</div>
            <div className="text-[var(--text-secondary)]">{rule.description}</div>
            {rule.lastRunAt && (
              <div className="text-[10px] text-[var(--text-muted)] mt-0.5">
                Last run: {new Date(rule.lastRunAt).toLocaleString()} · Total sent: {rule.totalSent || 0}
              </div>
            )}
          </div>
          <div className="flex items-center gap-3">
            {rule.trigger === 'meeting_reminder' && (
              <Input
                type="number"
                className="h-8 w-24 text-xs"
                defaultValue={rule.offsetMinutes}
                onBlur={async (e) => {
                  await adminApi.updateEmailAutomation(rule.key, {
                    offsetMinutes: Number(e.target.value),
                  });
                  queryClient.invalidateQueries({ queryKey: ['admin-email-automations'] });
                }}
              />
            )}
            <Switch
              checked={rule.enabled}
              onCheckedChange={async (v) => {
                await adminApi.updateEmailAutomation(rule.key, { enabled: v });
                toast.success(`${rule.name} ${v ? 'enabled' : 'disabled'}`);
                queryClient.invalidateQueries({ queryKey: ['admin-email-automations'] });
              }}
            />
          </div>
        </Card>
      ))}
    </div>
  );
}
