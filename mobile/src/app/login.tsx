import { font, radius, space } from '@enose/shared';
import { Citrus } from 'lucide-react-native';
import { useState } from 'react';
import { router } from 'expo-router';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, Field, FormError, Input, Text } from '../components/ui';
import { session } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useTheme } from '../lib/theme';

export default function Login() {
  const { c } = useTheme();
  const { signIn } = useAuth();
  const [server, setServer] = useState(session.server());
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await signIn(server, email.trim(), password);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: space[6], gap: space[6] }} keyboardShouldPersistTaps="handled">
          <View style={{ gap: space[4] }}>
            <View style={{ width: 52, height: 52, borderRadius: radius.lg, backgroundColor: c.accent, alignItems: 'center', justifyContent: 'center' }}>
              <Citrus size={28} color={c.onAccent} />
            </View>
            <View style={{ gap: space[1] }}>
              <Text variant="title">Smart E-Nose</Text>
              <Text variant="muted" style={{ fontSize: font.size.lg }}>
                Sign in to monitor your devices.
              </Text>
            </View>
          </View>

          <View style={{ gap: space[4] }}>
            <FormError error={error} />
            <Field label="Email">
              <Input value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" textContentType="emailAddress" />
            </Field>
            <Field label="Password">
              <Input value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" textContentType="password" onSubmitEditing={submit} />
            </Field>
            <Field label="Server" hint="The address of the E-Nose API, e.g. http://192.168.1.20:8000">
              <Input value={server} onChangeText={setServer} autoCapitalize="none" autoCorrect={false} keyboardType="url" />
            </Field>
            <Button title="Sign in" variant="primary" onPress={submit} loading={busy} disabled={!email || !password || !server} />
            <Button title="Create an account" variant="ghost" onPress={() => router.push({ pathname: '/signup', params: { server } })} />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
