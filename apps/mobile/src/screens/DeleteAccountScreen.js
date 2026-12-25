import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useAuth } from '../context/AuthContext';
import { Banner, Button, Card, Field, Icon } from '../ui/components';
import TopBar from '../ui/TopBar';
import { colors, space, type } from '../ui/theme';

const Point = ({ icon, children }) => (
  <View style={styles.point}>
    <Icon name={icon} size={20} color={colors.ink2} />
    <Text style={[type.body, styles.pointText]}>{children}</Text>
  </View>
);

const DeleteAccountScreen = ({ navigation }) => {
  const { user, deleteAccount } = useAuth();
  const hasPassword = user?.has_password !== false;
  const [answer, setAnswer] = useState('');
  const [deleteReports, setDeleteReports] = useState(false);
  const [error, setError] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const ready = hasPassword ? Boolean(answer) : answer.trim() === 'DELETE';

  const submit = async () => {
    try {
      setDeleting(true);
      setError(null);
      await deleteAccount({
        ...(hasPassword ? { password: answer } : { confirm: answer.trim() }),
        delete_reports: deleteReports,
      });
      // The app returns to the sign-in screen by itself.
    } catch (err) {
      setError(err.message);
      setDeleting(false);
    }
  };

  return (
    <View style={styles.screen}>
      <TopBar
        title="Delete my account"
        onBack={() => navigation.goBack()}
        backTestID="delete-back"
      />
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <Banner tone="warning">
          This can&apos;t be undone. To keep a copy, go back and choose
          &quot;Download my data&quot; first.
        </Banner>

        <Card style={styles.card}>
          <Point icon="account-remove-outline">
            Your name, email, phone number and sign-ins are deleted.
          </Point>
          <Point icon="map-marker-outline">
            Your reports stay so the city can still fix the problems, but nobody
            can see that you made them.
          </Point>
          <Point icon="bell-off-outline">
            You will no longer get updates about them.
          </Point>
        </Card>

        <Pressable
          onPress={() => setDeleteReports(!deleteReports)}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: deleteReports }}
          style={styles.option}
          testID="delete-reports"
        >
          <Icon
            name={deleteReports ? 'checkbox-marked' : 'checkbox-blank-outline'}
            size={24}
            color={deleteReports ? colors.brand : colors.muted}
          />
          <View style={styles.pointText}>
            <Text style={type.bodyStrong}>Also delete my open reports</Text>
            <Text style={type.caption}>
              Only those nobody has started on or supports.
            </Text>
          </View>
        </Pressable>

        <Field
          testID="delete-confirm"
          label={hasPassword ? 'Your password' : 'Type DELETE to confirm'}
          value={answer}
          onChangeText={setAnswer}
          secure={hasPassword}
          autoCapitalize={hasPassword ? 'none' : 'characters'}
          autoCorrect={false}
        />
        {error ? <Banner tone="error">{error}</Banner> : null}
        <Button
          title="Delete my account"
          icon="delete-outline"
          onPress={submit}
          loading={deleting}
          disabled={!ready}
          testID="delete-submit"
          style={ready && !deleting ? styles.danger : undefined}
        />
        <Button
          variant="secondary"
          title="Keep my account"
          onPress={() => navigation.goBack()}
          disabled={deleting}
        />
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { padding: space.lg, gap: space.lg, paddingBottom: space.xxxl },
  card: { gap: space.md },
  point: { flexDirection: 'row', gap: space.md },
  pointText: { flex: 1 },
  option: { flexDirection: 'row', gap: space.md, alignItems: 'center' },
  danger: { backgroundColor: colors.danger, borderColor: colors.danger },
});

export default DeleteAccountScreen;
