import { Icon, List } from '@vicinae/api';
import { flavors } from '@catppuccin/palette';
import { ColorActions } from './color-list';

export default function Palette() {
  return <List searchBarPlaceholder="Search Catppuccin colors…">
    {Object.values(flavors).map((flavor) => <List.Section key={flavor.name} title={flavor.name}>
      {Object.entries(flavor.colors).map(([key, color]) => <List.Item key={`${flavor.name}-${key}`}
        title={color.name} subtitle={color.hex} keywords={[flavor.name, key, color.hex.slice(1)]}
        icon={{ source: Icon.CircleFilled, tintColor: color.hex }} actions={<ColorActions color={color.hex} />} />)}
    </List.Section>)}
  </List>;
}
