/**
 * Component-test setup.
 *
 * React Native Testing Library v13+ registers its matchers automatically, so
 * there is no extend-expect import to make. Silence the animation warning that
 * Reanimated emits under Jest, which is noise rather than signal.
 */
jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));
