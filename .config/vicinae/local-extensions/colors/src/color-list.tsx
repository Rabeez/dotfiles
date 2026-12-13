import { Action, ActionPanel, Icon, List } from '@vicinae/api';
import { formats } from './formats';

export function ColorActions({ color }: { color: string }) {
  return <ActionPanel>{formats(color).map(({ name, value }) => (
    <Action.CopyToClipboard key={name} title={`Copy as ${name}`} content={value} />
  ))}</ActionPanel>;
}

export function ColorFormats({ color, onChange }: { color: string; onChange?: (color: string) => void }) {
  const values = formats(color);
  return <List searchBarPlaceholder={onChange ? 'Paste or type a CSS color…' : 'Find a color format…'}
    {...(onChange && { searchText: color, onSearchTextChange: onChange, filtering: false })}>
    <List.EmptyView title="Enter a CSS color" description="HEX, RGB, HSL, OKLCH, or a named color" />
    {values.map(({ name, value }) => <List.Item key={name} title={value} subtitle={name}
      icon={{ source: Icon.CircleFilled, tintColor: values[0]?.value }}
      actions={<ActionPanel><Action.CopyToClipboard title={`Copy as ${name}`} content={value} /></ActionPanel>} />)}
  </List>;
}
