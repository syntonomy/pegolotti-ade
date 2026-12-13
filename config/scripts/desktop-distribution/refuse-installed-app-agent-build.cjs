// Fail before the long JavaScript build, not only at electron-builder's beforePack.
require('../../pegolotti-distribution-build.cjs').assertNotInstalledAppAgent()
