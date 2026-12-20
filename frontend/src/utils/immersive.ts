import { AppState, Platform } from 'react-native';
import * as NavigationBar from 'expo-navigation-bar';

async function hideNavigationBar() {
  if (Platform.OS !== 'android') return;
  try {
    await NavigationBar.setVisibilityAsync('hidden');
  } catch {
    // Ignore: the bar simply stays visible on devices that refuse the call.
  }
}

hideNavigationBar();

AppState.addEventListener('change', (state) => {
  if (state === 'active') hideNavigationBar();
});
