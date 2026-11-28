/* eslint-env jest */
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
// Native modules reached through ToolsManager -> MCP connectors
jest.mock('react-native-device-info', () =>
  require('react-native-device-info/jest/react-native-device-info-mock'),
);
jest.mock('react-native-keychain', () => {
  const store = {};
  return {
    ACCESSIBLE: { AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'AccessibleAfterFirstUnlockThisDeviceOnly' },
    getGenericPassword: jest.fn(async ({ service } = {}) => store[service] ?? false),
    setGenericPassword: jest.fn(async (username, password, { service } = {}) => {
      store[service] = { username, password, service };
      return true;
    }),
    resetGenericPassword: jest.fn(async ({ service } = {}) => {
      delete store[service];
      return true;
    }),
  };
});
