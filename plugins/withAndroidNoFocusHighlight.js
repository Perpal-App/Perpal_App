const { AndroidConfig, withAndroidStyles } = require('expo/config-plugins');

/**
 * Turns off Android's default focus highlight (API 26+) in the app theme.
 *
 * Android draws a translucent grey box over whichever view holds input focus when the window regains
 * focus from keyboard or D-pad navigation, and on returning from another activity (a sign-in's Custom
 * Tab) it restores focus to a focusable view. React Native makes every `accessible` view and every
 * Pressable focusable, so coming back from Google or X sign-in left a grey box over the Perpal logotype.
 * The app shows its own pressed states and TalkBack draws its own accessibility focus, so this
 * highlight is never needed.
 */
module.exports = function withAndroidNoFocusHighlight(config) {
  return withAndroidStyles(config, (mod) => {
    mod.modResults = AndroidConfig.Styles.assignStylesValue(mod.modResults, {
      add: true,
      parent: AndroidConfig.Styles.getAppThemeGroup(),
      name: 'android:defaultFocusHighlightEnabled',
      value: 'false',
      targetApi: '26',
    });
    return mod;
  });
};
