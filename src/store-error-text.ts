import {t} from './i18n';

export const storeErrorText=(error:unknown)=>{
 const message=error instanceof Error?error.message:String(error);const code=message.match(/STORE_[A-Z_]+/)?.[0];
 const labels:Record<string,string>={STORE_EXTENSION_NOT_INSTALLED:'此扩展已卸载。',STORE_CHECK_UPDATE_FIRST:'本地版本已变化，请重新检查扩展更新。',STORE_INVALID_UPDATE_RECORD:'更新信息校验失败，请重新检查扩展更新。',STORE_UPDATE_CHANGED:'可用版本已变化，请重新检查扩展更新。',STORE_NOT_CONFIGURED:'尚未连接精选目录。已安装内容仍可管理和使用。',STORE_UNTRUSTED_SOURCE:'此链接来自尚未信任的目录，无法打开或安装。请向团队确认来源，并按测试文档配置可信目录。',STORE_DOWNLOAD_FAILED:'下载失败，请检查网络后重试。',STORE_CATALOG_EXPIRED:'目录已过期，请刷新后重试。',STORE_IDENTITY_CONFLICT:'已有同名内容。请先管理本机安装，避免覆盖已有工作。',STORE_INSTALL_BUSY:'此内容正在安装，请等待完成。',STORE_INSTALL_CANCELLED:'安装已取消，原有内容未改变。',STORE_DOWNLOAD_CANCELLED:'安装已取消，原有内容未改变。',STORE_RELEASE_UNAVAILABLE:'此发行版本已停止提供，请刷新目录。',STORE_HOST_VERSION_UNSUPPORTED:'当前应用版本不满足此内容的要求，请先更新应用。',STORE_PLATFORM_UNSUPPORTED:'此内容暂不支持当前系统或处理器。'};
 if(code)return t(labels[code]||'目录或安装包校验未通过，请刷新后重试。');
 if(/fetch failed|failed to fetch|networkerror|network request failed|ECONN|ENOTFOUND|ETIMEDOUT|ERR_CONNECTION|Download failed/i.test(message))return t('连接失败，请检查网络或测试服务连接后重试。');
 return message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/,'');
};
