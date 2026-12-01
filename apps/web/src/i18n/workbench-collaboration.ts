import { i18n } from "./i18n.js";
import { collaboration as enCollaboration } from "./locales/en/workbench-collaboration.js";
import { collaboration as zhCollaboration } from "./locales/zh-CN/workbench-collaboration.js";

i18n.addResourceBundle("zh-CN", "workbench", { collaboration: zhCollaboration }, true, true);
i18n.addResourceBundle("en", "workbench", { collaboration: enCollaboration }, true, true);
