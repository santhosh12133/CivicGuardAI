import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useAuth } from '../context/AuthContext';
import { Icon } from '../ui/components';
import { colors, radius, space, type } from '../ui/theme';

/** Says that the server is filled with invented reports, for showing CivicFix. */
const DemoNotice = ({ style }) => {
  const { providers } = useAuth();
  if (!providers.demo) return null;
  return (
    <View style={[styles.notice, style]} testID="demo-notice">
      <Icon name="presentation" size={16} color="#ffffff" />
      <Text style={styles.text}>Demonstration with sample reports</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    backgroundColor: colors.ink,
    borderRadius: radius.md,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
  },
  text: { ...type.label, color: '#ffffff' },
});

export default DemoNotice;
