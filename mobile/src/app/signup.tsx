import { createApi, type SignupMode, space } from '@enose/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { CheckCircle2 } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { Banner, Button, Card, Empty, Field, FormError, Input, Loading, Text } from '../components/ui';
import { session } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useTheme } from '../lib/theme';

export default function Signup() {
  const { c } = useTheme();
  const { signUp } = useAuth();
  const params = useLocalSearchParams<{ server?: string }>();
  const [server, setServer] = useState(params.server || session.server());
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(false);
  const [mode, setMode] = useState<SignupMode | null>(null);
  const [modeError, setModeError] = useState<unknown>(null);

  // Ask the server typed here (not the saved one) whether it accepts sign-ups.
  useEffect(() => {
    let live = true;
    setMode(null);
    setModeError(null);
    const t = setTimeout(() => {
      createApi({ baseUrl: () => server, getToken: () => null })
        .authConfig()
        .then((cfg) => live && setMode(cfg.signup))
        .catch((e) => live && setModeError(e));
    }, 400);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [server]);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const waiting = await signUp(server, email.trim(), name.trim(), password);
      if (waiting) setPending(true);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  if (pending)
    return (
      <View style={{ flex: 1, backgroundColor: c.bg, padding: space[4] }}>
        <Card>
          <Empty title="Account created" icon={<CheckCircle2 size={20} color={c.fresh} />} action={<Button title="Back to sign in" onPress={() => router.back()} />}>
            An admin needs to approve it before you can sign in.
          </Empty>
        </Card>
      </View>
    );

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={{ padding: space[4], gap: space[4] }} keyboardShouldPersistTaps="handled">
        <Field label="Server" hint="The address of the E-Nose API">
          <Input value={server} onChangeText={setServer} autoCapitalize="none" autoCorrect={false} keyboardType="url" />
        </Field>
        {modeError ? (
          <FormError error={modeError} />
        ) : mode === null ? (
          <Loading />
        ) : mode === 'closed' ? (
          <Card>
            <Empty title="Sign-up is closed">Ask an admin to create an account for you.</Empty>
          </Card>
        ) : (
          <>
            {mode === 'approval' && <Banner>New accounts can monitor devices once an admin approves them.</Banner>}
            <FormError error={error} />
            <Field label="Name">
              <Input value={name} onChangeText={setName} autoComplete="name" textContentType="name" maxLength={120} />
            </Field>
            <Field label="Email">
              <Input value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" textContentType="emailAddress" />
            </Field>
            <Field label="Password" hint="At least 8 characters">
              <Input value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" textContentType="newPassword" />
            </Field>
            <Button title="Create account" variant="primary" onPress={submit} loading={busy} disabled={!name || !email || password.length < 8} />
            <Text variant="small" style={{ textAlign: 'center' }}>New accounts are viewers: they can monitor, acknowledge alerts and record sessions.</Text>
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
