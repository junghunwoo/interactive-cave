# CAVE-specific config: does not overwrite a pre-existing Wi-Fi config.py on the board.
SDA_PIN = 8
SCL_PIN = 9
I2C_ADDRESS = 0x68
# Signed 1-based indices: map sensor raw axes into head X right, Y up, Z back.
# Default assumes sensor X=head X, sensor Z=head Y, sensor -Y=head Z.
# For first trials: raw +X to wearer's right, +Y forward, +Z up (component side up).
# Gravity aligns up, but cannot identify the horizontal forward direction.
# Hand-held mounting is NOT verified. Confirm signs once, then reuse this grip.
AXIS_MAP = (1, 3, -2)
DEVICE_ID = 'glasses-imu-01'
CALIBRATION_MS = 10000
PREPARE_MS = 3000  # Time to grip/align the sensor before the fixed 10s calibration.
CALIBRATION_GYRO_STD_MAX = .035  # rad/s, about 2 deg/s; allows small hand tremor.
MAX_SESSION_MS = 300000  # Includes the initial 10-second calibration. Never extended by RECENTER.
SAMPLE_MS = 10
PUBLISH_MS = 100  # USB telemetry10Hz; sample target remains10ms, browser MQTT remains4Hz.
GRAVITY = 9.80665
TILT_GAIN = 1.5
