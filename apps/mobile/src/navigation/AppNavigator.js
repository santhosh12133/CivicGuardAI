import React from 'react';
import { StyleSheet, View } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import LoginScreen from '../screens/LoginScreen';
import SignupScreen from '../screens/SignupScreen';
import ServerScreen from '../screens/ServerScreen';
import PhoneLoginScreen from '../screens/PhoneLoginScreen';
import ForgotPasswordScreen from '../screens/ForgotPasswordScreen';
import HomeScreen, { MyReportsScreen } from '../screens/HomeScreen';
import ReportScreen from '../screens/ReportScreen';
import PrivacyScreen from '../screens/PrivacyScreen';
import ProfileScreen from '../screens/ProfileScreen';
import IssueDetailScreen from '../screens/IssueDetailScreen';
import NotificationsScreen from '../screens/NotificationsScreen';
import DeleteAccountScreen from '../screens/DeleteAccountScreen';
import { useAuth } from '../context/AuthContext';
import { NotificationsProvider } from '../context/NotificationsContext';
import { Logo } from '../ui/components';
import { colors, navigationTheme } from '../ui/theme';

const Stack = createNativeStackNavigator();
const Tab = createBottomTabNavigator();

// Native transitions: screens slide in from the right, like the rest of Android.
const stackOptions = {
  headerShown: false,
  animation: 'slide_from_right',
  contentStyle: { backgroundColor: colors.background },
};

const TAB_ICONS = {
  Home: ['home-outline', 'home'],
  MyReports: ['document-text-outline', 'document-text'],
  Profile: ['person-circle-outline', 'person-circle'],
};

const tabOptions =
  (insets) =>
  ({ route }) => ({
    headerShown: false,
    animation: 'fade',
    sceneStyle: { backgroundColor: colors.background },
    tabBarActiveTintColor: colors.brand,
    tabBarInactiveTintColor: colors.muted,
    tabBarLabelStyle: styles.tabLabel,
    // Sized from the safe-area inset so labels clear Android's gesture bar.
    tabBarStyle: [
      styles.tabBar,
      { height: 64 + insets.bottom, paddingBottom: insets.bottom + 8 },
    ],
    tabBarIcon: ({ color, focused }) =>
      route.name === 'Report' ? (
        // Reporting is what the app is for: its button stands out on every tab.
        <View style={styles.reportIcon}>
          <Ionicons name="add" color="#ffffff" size={24} />
        </View>
      ) : (
        <Ionicons
          name={TAB_ICONS[route.name][focused ? 1 : 0]}
          color={color}
          size={24}
        />
      ),
  });

// An explicit label, so screen readers (and the tests) read "My reports"
// rather than the icon glyph followed by the label.
const tab = (title, testID) => ({
  title,
  tabBarAccessibilityLabel: title,
  tabBarButtonTestID: testID,
});

const MainTabs = () => {
  const insets = useSafeAreaInsets();
  return (
    <Tab.Navigator screenOptions={tabOptions(insets)}>
      <Tab.Screen
        name="Home"
        component={HomeScreen}
        options={tab('Home', 'tab-home')}
      />
      <Tab.Screen
        name="Report"
        component={ReportScreen}
        options={tab('Report', 'tab-report')}
      />
      <Tab.Screen
        name="MyReports"
        component={MyReportsScreen}
        options={tab('My reports', 'tab-my-reports')}
      />
      <Tab.Screen
        name="Profile"
        component={ProfileScreen}
        options={tab('Profile', 'tab-profile')}
      />
    </Tab.Navigator>
  );
};

const SignedInNavigator = () => (
  <NotificationsProvider>
    <Stack.Navigator screenOptions={stackOptions}>
      <Stack.Screen
        name="HomeTab"
        component={MainTabs}
        options={{ animation: 'fade' }}
      />
      <Stack.Screen name="IssueDetail" component={IssueDetailScreen} />
      <Stack.Screen name="Notifications" component={NotificationsScreen} />
      <Stack.Screen name="DeleteAccount" component={DeleteAccountScreen} />
      <Stack.Screen name="Privacy" component={PrivacyScreen} />
    </Stack.Navigator>
  </NotificationsProvider>
);

// Without a server address (a build made before the server existed) the app
// starts on the server screen.
const AuthNavigator = ({ hasServer }) => (
  <Stack.Navigator
    screenOptions={stackOptions}
    initialRouteName={hasServer ? 'Login' : 'Server'}
  >
    <Stack.Screen
      name="Login"
      component={LoginScreen}
      options={{ animation: 'fade' }}
    />
    <Stack.Screen name="Signup" component={SignupScreen} />
    <Stack.Screen name="Server" component={ServerScreen} />
    <Stack.Screen name="PhoneLogin" component={PhoneLoginScreen} />
    <Stack.Screen name="ForgotPassword" component={ForgotPasswordScreen} />
    <Stack.Screen name="Privacy" component={PrivacyScreen} />
  </Stack.Navigator>
);

const LoadingView = () => (
  <View style={styles.loading}>
    <Logo size={72} />
  </View>
);

const AppNavigator = () => {
  const { user, initializing, serverUrl } = useAuth();

  if (initializing) return <LoadingView />;

  return (
    <NavigationContainer theme={navigationTheme}>
      {user && serverUrl ? (
        <SignedInNavigator />
      ) : (
        <AuthNavigator hasServer={Boolean(serverUrl)} />
      )}
    </NavigationContainer>
  );
};

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  tabBar: {
    backgroundColor: colors.surface,
    borderTopColor: colors.line,
    borderTopWidth: StyleSheet.hairlineWidth,
    elevation: 0,
    paddingTop: 8,
  },
  reportIcon: {
    width: 46,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.brand,
  },
  tabLabel: { fontSize: 12, fontWeight: '600' },
});

export default AppNavigator;
