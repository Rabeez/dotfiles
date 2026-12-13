import { Clipboard, type LaunchProps } from '@vicinae/api';
import { useEffect, useState } from 'react';
import { ColorFormats } from './color-list';
import { formats } from './formats';

export default function Convert({ launchContext }: LaunchProps<{ launchContext: { color?: string } }>) {
  const sampled = launchContext?.color;
  const [input, setInput] = useState(sampled ?? '');
  useEffect(() => {
    if (sampled) { setInput(sampled); return; }
    let active = true;
    void Clipboard.readText().then((value) => {
      if (active && formats(value).length) setInput((current) => current || value.trim());
    }).catch(() => {});
    return () => { active = false; };
  }, [sampled]);
  return <ColorFormats color={input} onChange={setInput} />;
}
