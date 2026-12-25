import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { IconButton } from '../ui/components';
import { useNotifications } from '../context/NotificationsContext';
import { colors } from '../ui/theme';

const BellButton = () => {
  const navigation = useNavigation();
  const { unread } = useNotifications();
  return (
    <View>
      <IconButton
        icon={unread ? 'bell' : 'bell-outline'}
        tone="outlined"
        onPress={() => navigation.navigate('Notifications')}
        accessibilityLabel={
          unread ? `Notifications, ${unread} unread` : 'Notifications'
        }
        testID="open-notifications"
      />
      {unread ? (
        <View style={styles.badge} pointerEvents="none">
          <Text style={styles.badgeText}>{unread > 9 ? '9+' : unread}</Text>
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  badge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.danger,
    borderWidth: 1.5,
    borderColor: colors.background,
  },
  badgeText: {
    color: '#ffffff',
    fontSize: 10,
    lineHeight: 13,
    fontWeight: '700',
  },
});

export default BellButton;
