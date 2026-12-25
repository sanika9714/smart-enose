// Mobile counterparts of frontend/src/components/ui.tsx, built on the same @enose/shared tokens.
import {
  ApiError,
  type Freshness,
  FRESHNESS_LABEL,
  type Prediction,
  font,
  freshnessColors,
  pct,
  radius,
  severityColors,
  space,
} from '@enose/shared';
import { AlertTriangle, Inbox, Info, RotateCw } from 'lucide-react-native';
import type { ComponentProps, ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text as RNText,
  TextInput,
  View,
  type ViewStyle,
} from 'react-native';
import { useTheme } from '../lib/theme';

// ---------- Text ----------

type TextVariant = 'title' | 'heading' | 'body' | 'muted' | 'small' | 'label' | 'value' | 'mono';

export function Text({ variant = 'body', style, ...rest }: ComponentProps<typeof RNText> & { variant?: TextVariant }) {
  const { c } = useTheme();
  const base = {
    title: { fontSize: font.size['3xl'], fontWeight: font.weight.bold, color: c.text, letterSpacing: -0.5 },
    heading: { fontSize: font.size.lg, fontWeight: font.weight.semibold, color: c.text },
    body: { fontSize: font.size.md + 1, color: c.text, lineHeight: 21 },
    muted: { fontSize: font.size.md, color: c.textMuted, lineHeight: 20 },
    small: { fontSize: font.size.xs, color: c.textMuted },
    label: { fontSize: font.size.sm, fontWeight: font.weight.medium, color: c.textMuted },
    value: { fontSize: font.size['3xl'], fontWeight: font.weight.bold, color: c.text, fontVariant: ['tabular-nums'] },
    mono: { fontSize: font.size.lg, fontWeight: font.weight.medium, color: c.text, fontVariant: ['tabular-nums'] },
  }[variant] as object;
  return <RNText style={[base, style]} {...rest} />;
}

// ---------- Layout ----------

/** Scrollable page body with pull-to-refresh. */
export function Screen(props: { children: ReactNode; onRefresh?: () => void; refreshing?: boolean }) {
  const { c } = useTheme();
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: c.bg }}
      contentContainerStyle={{ padding: space[4], gap: space[4], paddingBottom: space[10] }}
      refreshControl={
        props.onRefresh ? (
          <RefreshControl refreshing={!!props.refreshing} onRefresh={props.onRefresh} tintColor={c.accent} colors={[c.accent]} />
        ) : undefined
      }
    >
      {props.children}
    </ScrollView>
  );
}

export function Card({ children, style, padded = true }: { children: ReactNode; style?: ViewStyle; padded?: boolean }) {
  const { c } = useTheme();
  return (
    <View
      style={[
        { backgroundColor: c.surface, borderColor: c.border, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.lg },
        padded && { padding: space[4], gap: space[3] },
        style,
      ]}
    >
      {children}
    </View>
  );
}

export function Row({ children, style, between }: { children: ReactNode; style?: ViewStyle; between?: boolean }) {
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'center', gap: space[2] }, between && { justifyContent: 'space-between' }, style]}>
      {children}
    </View>
  );
}

export function Stat(props: { label: string; value: ReactNode; sub?: ReactNode; icon?: ReactNode }) {
  return (
    <Card style={{ flex: 1, minWidth: 140 }}>
      <Row>
        {props.icon}
        <Text variant="label">{props.label}</Text>
      </Row>
      <Text variant="value">{props.value}</Text>
      {props.sub ? typeof props.sub === 'string' ? <Text variant="muted">{props.sub}</Text> : props.sub : null}
    </Card>
  );
}

// ---------- Controls ----------

export function Button(props: {
  title: string;
  onPress: () => void;
  variant?: 'primary' | 'danger' | 'default' | 'ghost';
  icon?: ReactNode;
  loading?: boolean;
  disabled?: boolean;
  small?: boolean;
}) {
  const { c } = useTheme();
  const v = props.variant ?? 'default';
  const bg = v === 'primary' ? c.accent : v === 'ghost' ? 'transparent' : c.surface;
  const fg = v === 'primary' ? c.onAccent : v === 'danger' ? c.spoiled : c.text;
  const border = v === 'primary' ? c.accent : v === 'ghost' ? 'transparent' : c.borderStrong;
  const off = props.disabled || props.loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off, busy: !!props.loading }}
      disabled={off}
      onPress={props.onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: space[2],
        minHeight: props.small ? 36 : 48,
        paddingHorizontal: props.small ? space[3] : space[4],
        borderRadius: radius.md,
        backgroundColor: bg,
        borderWidth: 1,
        borderColor: border,
        opacity: off ? 0.55 : pressed ? 0.8 : 1,
      })}
    >
      {props.loading ? <ActivityIndicator size="small" color={fg} /> : props.icon}
      <RNText style={{ color: fg, fontWeight: font.weight.semibold, fontSize: props.small ? font.size.sm : font.size.lg - 1 }}>
        {props.title}
      </RNText>
    </Pressable>
  );
}

export function Segmented<T extends string>(props: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  const { c } = useTheme();
  return (
    <View
      accessibilityRole="tablist"
      style={{ flexDirection: 'row', padding: 3, gap: 2, borderRadius: radius.md, backgroundColor: c.surfaceAlt, borderColor: c.border, borderWidth: StyleSheet.hairlineWidth }}
    >
      {props.options.map((o) => {
        const on = o.value === props.value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            onPress={() => props.onChange(o.value)}
            style={{ flex: 1, alignItems: 'center', paddingVertical: space[2], borderRadius: radius.sm, backgroundColor: on ? c.surface : 'transparent' }}
          >
            <RNText style={{ fontSize: font.size.sm, fontWeight: font.weight.semibold, color: on ? c.text : c.textMuted }}>{o.label}</RNText>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A pill list for choosing one value (fruit, label, device). */
export function Choice<T extends string | number>(props: {
  value: T;
  options: { value: T; label: string; disabled?: boolean }[];
  onChange: (v: T) => void;
}) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space[2] }} accessibilityRole="radiogroup">
      {props.options.map((o) => {
        const on = o.value === props.value;
        return (
          <Pressable
            key={String(o.value)}
            accessibilityRole="radio"
            accessibilityState={{ checked: on, disabled: o.disabled }}
            disabled={o.disabled}
            onPress={() => props.onChange(o.value)}
            style={{
              paddingHorizontal: space[4],
              minHeight: 40,
              justifyContent: 'center',
              borderRadius: radius.pill,
              borderWidth: 1,
              borderColor: on ? c.accent : c.borderStrong,
              backgroundColor: on ? c.accentSoft : c.surface,
              opacity: o.disabled ? 0.45 : 1,
            }}
          >
            <RNText style={{ color: on ? c.accentText : c.text, fontWeight: font.weight.medium }}>{o.label}</RNText>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Field(props: { label: string; hint?: string; children: ReactNode }) {
  return (
    <View style={{ gap: 6 }}>
      <Text variant="label">{props.label}</Text>
      {props.children}
      {props.hint && <Text variant="small">{props.hint}</Text>}
    </View>
  );
}

export function Input(props: ComponentProps<typeof TextInput>) {
  const { c } = useTheme();
  return (
    <TextInput
      placeholderTextColor={c.textFaint}
      {...props}
      style={[
        {
          minHeight: 48,
          paddingHorizontal: space[3],
          borderRadius: radius.md,
          borderWidth: 1,
          borderColor: c.borderStrong,
          backgroundColor: c.surface,
          color: c.text,
          fontSize: font.size.lg,
        },
        props.multiline && { minHeight: 88, paddingTop: space[3], textAlignVertical: 'top' },
        props.style,
      ]}
    />
  );
}

export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return 'Something went wrong.';
}

export function FormError({ error }: { error: unknown }) {
  const { c } = useTheme();
  if (!error) return null;
  return (
    <View accessibilityRole="alert" style={{ padding: space[3], borderRadius: radius.md, backgroundColor: c.spoiledSoft }}>
      <RNText style={{ color: c.spoiled, fontWeight: font.weight.medium }}>{errorMessage(error)}</RNText>
    </View>
  );
}

// ---------- Status ----------

function Pill({ fg, bg, label, large, dot = true }: { fg: string; bg: string; label: string; large?: boolean; dot?: boolean }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        alignSelf: 'flex-start',
        gap: 6,
        backgroundColor: bg,
        borderRadius: radius.pill,
        paddingHorizontal: large ? space[3] : 10,
        height: large ? 32 : 24,
      }}
    >
      {dot && <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: fg }} />}
      <RNText style={{ color: fg, fontWeight: font.weight.semibold, fontSize: large ? font.size.md : font.size.xs }}>{label}</RNText>
    </View>
  );
}

export function FreshnessBadge({ value, large }: { value: Freshness | null | undefined; large?: boolean }) {
  const { c } = useTheme();
  const col = freshnessColors(c, value);
  return <Pill fg={col.fg} bg={col.bg} large={large} label={value ? FRESHNESS_LABEL[value] : 'Not scored'} />;
}

export function OnlineBadge({ online }: { online: boolean }) {
  const { c } = useTheme();
  return (
    <Pill
      fg={online ? c.fresh : c.textMuted}
      bg={online ? c.freshSoft : c.surfaceAlt}
      label={online ? 'Online' : 'Offline'}
    />
  );
}

export function SeverityBadge({ severity }: { severity: string }) {
  const { c } = useTheme();
  const col = severityColors(c, severity);
  return <Pill fg={col.fg} bg={col.bg} dot={false} label={severity === 'critical' ? 'Critical' : severity === 'warning' ? 'Warning' : 'Info'} />;
}

export function ProbabilityBar({ p }: { p: Prediction }) {
  const { c } = useTheme();
  const parts: [Freshness, number, string][] = [
    ['Fresh', p.prob_fresh, c.fresh],
    ['Medium', p.prob_medium, c.medium],
    ['Spoiled', p.prob_spoiled, c.spoiled],
  ];
  return (
    <View style={{ gap: space[2] }}>
      <View
        accessibilityLabel={parts.map(([k, v]) => `${FRESHNESS_LABEL[k]} ${pct(v)}`).join(', ')}
        style={{ flexDirection: 'row', height: 8, borderRadius: 4, overflow: 'hidden', backgroundColor: c.surfaceAlt }}
      >
        {parts.map(([k, v, col]) => (
          <View key={k} style={{ flex: v, backgroundColor: col }} />
        ))}
      </View>
      <Row style={{ gap: space[4], flexWrap: 'wrap' }}>
        {parts.map(([k, v, col]) => (
          <Row key={k} style={{ gap: 6 }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: col }} />
            <Text variant="small">
              {FRESHNESS_LABEL[k]} {pct(v)}
            </Text>
          </Row>
        ))}
      </Row>
    </View>
  );
}

export function Metric(props: { label: string; value: string; unit?: string }) {
  const { c } = useTheme();
  return (
    <View style={{ flexGrow: 1, flexBasis: '45%', padding: space[3], borderRadius: radius.md, backgroundColor: c.surfaceAlt, gap: 2 }}>
      <Text variant="small">{props.label}</Text>
      <Text variant="mono">
        {props.value}
        {props.unit ? <Text variant="small"> {props.unit}</Text> : null}
      </Text>
    </View>
  );
}

export function Metrics({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space[2] }}>{children}</View>;
}

export function Banner({ tone = 'info', children }: { tone?: 'info' | 'warn'; children: ReactNode }) {
  const { c } = useTheme();
  const Icon = tone === 'warn' ? AlertTriangle : Info;
  return (
    <View
      style={{
        flexDirection: 'row',
        gap: space[3],
        padding: space[3],
        borderRadius: radius.md,
        backgroundColor: tone === 'warn' ? c.mediumSoft : c.infoSoft,
      }}
    >
      <Icon size={16} color={tone === 'warn' ? c.medium : c.info} style={{ marginTop: 2 }} />
      <Text variant="body" style={{ flex: 1, fontSize: font.size.md }}>
        {children}
      </Text>
    </View>
  );
}

// ---------- Loading, empty, error ----------

export function Loading() {
  const { c } = useTheme();
  return (
    <View style={{ paddingVertical: space[12], alignItems: 'center' }} accessibilityLabel="Loading">
      <ActivityIndicator color={c.accent} />
    </View>
  );
}

export function Empty(props: { title: string; children?: ReactNode; icon?: ReactNode; action?: ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ alignItems: 'center', gap: space[2], paddingVertical: space[8], paddingHorizontal: space[4] }}>
      <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: c.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
        {props.icon ?? <Inbox size={20} color={c.textFaint} />}
      </View>
      <Text variant="heading" style={{ textAlign: 'center' }}>{props.title}</Text>
      {props.children ? <Text variant="muted" style={{ textAlign: 'center' }}>{props.children}</Text> : null}
      {props.action}
    </View>
  );
}

export function ErrorView({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { c } = useTheme();
  return (
    <Card>
      <Empty
        title="Couldn't load this"
        icon={<AlertTriangle size={20} color={c.medium} />}
        action={onRetry && <Button small title="Try again" icon={<RotateCw size={14} color={c.text} />} onPress={onRetry} />}
      >
        {errorMessage(error)}
      </Empty>
    </Card>
  );
}

/** Loading → error → content, the same way on every screen (as QueryView on the web). */
export function QueryView<T>(props: {
  query: { data: T | undefined; isPending: boolean; error: unknown; refetch: () => unknown };
  children: (d: T) => ReactNode;
}) {
  const { query } = props;
  if (query.isPending) return <Loading />;
  if (query.error || query.data === undefined) return <ErrorView error={query.error} onRetry={() => query.refetch()} />;
  return <>{props.children(query.data)}</>;
}
