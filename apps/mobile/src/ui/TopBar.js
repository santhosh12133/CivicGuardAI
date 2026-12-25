import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { IconButton } from './components';
import { colors, space, type } from './theme';

/** Top of a screen opened from another one: back, title and an optional action. */
const TopBar = ({ onBack, title, right, backTestID }) => {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.topBar, { paddingTop: insets.top + space.xs }]}>
      <IconButton
        icon="arrow-left"
        onPress={onBack}
        accessibilityLabel="Back"
        testID={backTestID}
      />
      <Text style={[type.heading, styles.title]} numberOfLines={1}>
        {title}
      </Text>
      <View style={styles.side}>{right}</View>
    </View>
  );
};

const styles = StyleSheet.create({
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.sm,
    paddingBottom: space.xs,
    backgroundColor: colors.background,
  },
  title: { flex: 1, textAlign: 'center' },
  side: { minWidth: 40, alignItems: 'flex-end' },
});

export default TopBar;
