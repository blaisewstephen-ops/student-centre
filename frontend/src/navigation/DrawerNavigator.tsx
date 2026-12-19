import React, { useEffect, useState } from 'react';
import {
  Share,
  StyleSheet,
  View,
  Text,
} from 'react-native';
import {
  createDrawerNavigator,
  DrawerContentScrollView,
  DrawerItem,
} from '@react-navigation/drawer';
import type { DrawerContentComponentProps } from '@react-navigation/drawer';
import { Ionicons } from '@expo/vector-icons';

import MainTabsWithUnitReminder from './MainTabsWithUnitReminder';
import SettingsScreen from '../screens/SettingsScreen';
import SecurityPrivacyScreen from '../screens/SecurityPrivacyScreen';
import { colors } from '../theme/colors';
import { DrawerParamList } from './types';

const Drawer = createDrawerNavigator<DrawerParamList>();

function CustomDrawerContent(
  props: DrawerContentComponentProps
) {
  const { navigation } = props;
  const [toastVisible, setToastVisible] = useState(false);

  useEffect(() => {
    if (!toastVisible) return;

    const timeout = setTimeout(() => {
      setToastVisible(false);
    }, 3000);

    return () => clearTimeout(timeout);
  }, [toastVisible]);

  const showComingSoonToast = () => {
    setToastVisible(true);
  };

  const handleShareApp = async () => {
    navigation.closeDrawer();

    try {
      await Share.share({
        message:
          'Check out Student Centre — a global academic and learning platform.',
      });
    } catch {
      // The native share sheet may be dismissed by the user.
      // No navigation state needs to be changed.
    }
  };

  return (
    <DrawerContentScrollView
      {...props}
      contentContainerStyle={styles.container}
    >
      <View style={styles.menuItems}>
        <DrawerItem
          label="Become a leader"
          icon={({ color, size }) => (
            <Ionicons name="ribbon-outline" size={size} color={color} />
          )}
          activeTintColor={colors.primary}
          activeBackgroundColor={`${colors.primary}1A`}
          onPress={() => {
            navigation.closeDrawer();
            (navigation.getParent() as any)?.navigate('Election');
          }}
        />
        <DrawerItem
          label="Settings"
          icon={({ color, size }) => (
            <Ionicons
              name="settings-outline"
              size={size}
              color={color}
            />
          )}
          activeTintColor={colors.primary}
          activeBackgroundColor={`${colors.primary}1A`}
          onPress={() => navigation.navigate('Settings')}
        />

        <DrawerItem
          label="Security and Privacy"
          icon={({ color, size }) => (
            <Ionicons
              name="shield-checkmark-outline"
              size={size}
              color={color}
            />
          )}
          activeTintColor={colors.primary}
          activeBackgroundColor={`${colors.primary}1A`}
          onPress={() => navigation.navigate('SecurityPrivacy')}
        />

        <DrawerItem
          label="Support"
          icon={({ color, size }) => (
            <Ionicons
              name="help-circle-outline"
              size={size}
              color={color}
            />
          )}
          activeTintColor={colors.primary}
          activeBackgroundColor={`${colors.primary}1A`}
          onPress={showComingSoonToast}
        />

        <DrawerItem
          label="Donate"
          icon={({ color, size }) => (
            <Ionicons
              name="heart-outline"
              size={size}
              color={color}
            />
          )}
          activeTintColor={colors.primary}
          activeBackgroundColor={`${colors.primary}1A`}
          onPress={showComingSoonToast}
        />

        <DrawerItem
          label="Share App"
          icon={({ color, size }) => (
            <Ionicons
              name="share-social-outline"
              size={size}
              color={color}
            />
          )}
          activeTintColor={colors.primary}
          activeBackgroundColor={`${colors.primary}1A`}
          onPress={handleShareApp}
        />

      </View>

      {toastVisible && (
        <View style={styles.toast}>
          <Text style={styles.toastText}>Coming soon</Text>
        </View>
      )}
    </DrawerContentScrollView>
  );
}

export default function DrawerNavigator() {
  return (
    <Drawer.Navigator
      drawerContent={(props) => (
        <CustomDrawerContent {...props} />
      )}
      screenOptions={{
        headerShown: false,
        drawerStyle: { backgroundColor: colors.background },
        drawerActiveTintColor: colors.primary,
        drawerActiveBackgroundColor: `${colors.primary}1A`,
        drawerInactiveTintColor:
          colors.textSecondary || '#666',
      }}
    >
      <Drawer.Screen
        name="AppTabs"
        component={MainTabsWithUnitReminder}
      />
      <Drawer.Screen
        name="Settings"
        component={SettingsScreen}
      />
      <Drawer.Screen
        name="SecurityPrivacy"
        component={SecurityPrivacyScreen}
      />
    </Drawer.Navigator>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingTop: 20,
  },

  menuItems: {
    flex: 1,
  },

  toast: {
    position: 'absolute',
    bottom: 64,
    alignSelf: 'center',
  },

  toastText: {
    color: colors.primary,
    fontSize: 14,
  },
});