import {useLayoutEffect, useRef, useState} from 'react';
import {Check} from 'lucide-react';
import {Button} from './components/ui/button';
import {CardContent} from './components/ui/card';
import {Popover, PopoverContent, PopoverTitle, PopoverTrigger} from './components/ui/popover';
import {ToggleGroup, ToggleGroupItem} from './components/ui/toggle-group';
import {t} from './i18n';

type Props = {
  options: {id: string; label: string}[];
  selected: string;
  onChange(id: string): void;
};

export default function StoreCardFilters({options, selected, onChange}: Props) {
  const row = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  const [open, setOpen] = useState(false);
  const canOverflow = options.length > 1;

  useLayoutEffect(() => {
    const element = row.current;
    if (!element || !canOverflow) return;
    const measure = () => setCompact(element.clientWidth < 280);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [canOverflow]);

  if (!options.length) return null;
  const current = options.find(option => option.id === selected);
  const ordered = current ? [current, ...options.filter(option => option !== current)] : options;
  const visibleCount = compact ? 1 : 2;
  const hidden = ordered.slice(visibleCount);
  const moreLabel = t('查看其余 {count} 个分类或标签').replace('{count}', String(hidden.length));

  return <CardContent>
    <div ref={row} className="flex min-w-0 items-center gap-1">
      <ToggleGroup size="sm" spacing={1} className="min-w-0"
        aria-label={t('分类与标签')} value={current ? [selected] : []}
        onValueChange={values => onChange(String(values[0] || ''))}>
        {ordered.slice(0, visibleCount).map(option =>
          <ToggleGroupItem key={option.id} value={option.id} title={option.label} className="min-w-0 shrink bg-muted/50 font-normal">
            {option === current && <Check data-icon="inline-start" aria-hidden="true" />}
            <span className="truncate">{option.label}</span>
          </ToggleGroupItem>
        )}
      </ToggleGroup>
      {hidden.length > 0 && <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger render={<Button variant="ghost" size="sm" />} aria-label={moreLabel}>
          +{hidden.length}
        </PopoverTrigger>
        <PopoverContent align="start" className="w-fit max-w-(--available-width) gap-1">
          <PopoverTitle className="sr-only">{t('分类与标签')}</PopoverTitle>
          {hidden.map(option =>
            <Button key={option.id} variant="ghost" size="sm" className="h-auto min-h-7 justify-start text-start"
              onClick={() => { setOpen(false); onChange(option.id); }}>
              <span className="whitespace-normal [overflow-wrap:anywhere]">{option.label}</span>
            </Button>
          )}
        </PopoverContent>
      </Popover>}
    </div>
  </CardContent>;
}
