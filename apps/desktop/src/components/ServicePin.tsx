import { Pin, PinOff } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { services, type Service } from '@/lib/sourceSections';
import { useAppStore } from '@/stores/useAppStore';

export function ServicePin({ service, compact = false }: { service: Service; compact?: boolean }) {
  const { pinnedServices, setServicePinned, savingPin } = useAppStore();
  const pinned = pinnedServices[service];
  const Icon = pinned ? PinOff : Pin;
  const label = pinned ? `取消固定${services[service]}` : `将${services[service]}固定到侧栏`;
  return (
    <Button
      type="button" variant="ghost" size={compact ? 'icon' : 'sm'}
      title={label} aria-label={label} disabled={savingPin}
      onClick={() => void setServicePinned(service, !pinned).catch(() => toast.error('侧栏设置保存失败，请重试。'))}
    >
      <Icon className="h-3.5 w-3.5" />
      {!compact && (pinned ? '取消固定' : '固定到侧栏')}
    </Button>
  );
}
