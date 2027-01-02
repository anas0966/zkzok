/**
 * A bar chart of plain views (P6-03: the home's sales overview), the latest bar in full colour.
 * @module mobile
 */
import { View } from 'react-native';
import { calculateBarHeights } from '../home/home-figures.ts';
import { useTheme } from '../theme/theme.tsx';

/** The chart's height. */
const CHART_HEIGHT = 96;
/** A bar with nothing sold still shows a line. */
const MIN_BAR = 2;

/** Props of `BarChart`. */
export interface BarChartProps {
  readonly values: readonly number[];
  /** What the chart says, for screen readers. */
  readonly label: string;
}

/**
 * Renders the bars, oldest first (mirrored in Arabic with the layout).
 *
 * @param props - The values and their description.
 * @returns The chart.
 * @see calculateBarHeights - the heights.
 */
export function BarChart({ values, label }: BarChartProps): React.JSX.Element {
  const theme = useTheme();
  const heights = calculateBarHeights(values);
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
      style={{ height: CHART_HEIGHT, flexDirection: 'row', alignItems: 'flex-end', gap: 3 }}
    >
      {heights.map((height, index) => (
        <View
          // The bars are positions in time, not items that move.
          key={index}
          style={{
            flex: 1,
            height: Math.max(MIN_BAR, height * CHART_HEIGHT),
            borderRadius: theme.radius.sm,
            backgroundColor:
              index === heights.length - 1 ? theme.colors.primary : theme.colors.border,
          }}
        />
      ))}
    </View>
  );
}
