import { i18n } from "./i18n.js";
import { skillsMarket as enSkillsMarket } from "./locales/en/skills-market.js";
import { skillsMarket as zhSkillsMarket } from "./locales/zh-CN/skills-market.js";

i18n.addResourceBundle("zh-CN", "workbench", { skillsMarket: zhSkillsMarket }, true, true);
i18n.addResourceBundle("en", "workbench", { skillsMarket: enSkillsMarket }, true, true);
