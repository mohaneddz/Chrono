import path from "node:path";
import { createRaycastMock } from "./raycastMock";

// Vitest aliases "@raycast/api" to this file, because the real package only exists inside Raycast.
const mock = createRaycastMock(
  process.env.CHRONO_TEST_ROOT ?? "",
  path.resolve(__dirname, "..", "assets"),
);

export const {
  List,
  Action,
  ActionPanel,
  Form,
  Icon,
  Color,
  Keyboard,
  Toast,
  Alert,
  LaunchType,
  showToast,
  showHUD,
  confirmAlert,
  launchCommand,
  updateCommandMetadata,
  closeMainWindow,
  useNavigation,
  getPreferenceValues,
  environment,
} = mock;
