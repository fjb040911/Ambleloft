import type {MouseEventHandler, ReactNode} from 'react';
import type {LucideIcon} from 'lucide-react';
import {Button} from './components/ui/button';
import {Badge} from './components/ui/badge';
import {Card, CardFooter} from './components/ui/card';
import {ToolCardHeader} from './InstalledToolCard';
import './catalog-theme.css';

type Props = {
  Icon: LucideIcon;
  title: string;
  description?: string;
  kind: string;
  status?: string;
  onOpen: MouseEventHandler<HTMLButtonElement>;
  children?: ReactNode;
  source: ReactNode;
  actions: ReactNode;
};

export default function CatalogListingCard({Icon,title,description,kind,status,onOpen,children,source,actions}: Props) {
  return <Card className="store-card">
    <ToolCardHeader Icon={Icon}
      title={<Button variant="link" className="store-title-link block h-auto max-w-full whitespace-normal p-0 text-start text-base leading-snug text-inherit" onClick={onOpen}>{title}</Button>}
      details={<div className="store-card-labels">
        {status && <span className="store-state">{status}</span>}
        <Badge variant="outline">{kind}</Badge>
      </div>}>
      {description}
    </ToolCardHeader>
    {children}
    <CardFooter className="mt-auto grid grid-cols-[minmax(0,1fr)_auto] gap-2 border-border">
      <div className="store-card-meta flex min-w-0 items-center">{source}</div>
      <div className="store-card-actions">{actions}</div>
    </CardFooter>
  </Card>;
}
