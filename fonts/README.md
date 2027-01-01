# 冒險書網頁字型

本目錄的 WOFF2 檔由 Adobe 發行的繁體中文（臺灣）思源黑體 Source Han Sans TW 2.005 製作。原始字型及分割後的檔案均依 [SIL Open Font License 1.1](./OFL.txt) 發布。請於散布字型時一併保留授權檔。

- [原始可變字型 SourceHanSansTW-VF.ttf](https://github.com/adobe-fonts/source-han-sans/blob/a4f7cf94edfb9d7ffbdfc4841de276358bd7e0f2/Variable/TTF/Subset/SourceHanSansTW-VF.ttf)
- [Adobe 原始授權](https://github.com/adobe-fonts/source-han-sans/blob/0b993716f6910f0c8e00f957c767ab3cf5cb7602/LICENSE.txt)
- 原始 TTF 的 SHA-256 為 `cf6889f4c0f1adeaf814ca3e98cc692d9e2d706501cf7545b9b58f6e3966b6ac`。

使用 fontTools 4.63.0 和 Brotli 1.2.0 分割及壓縮字型，保留 250 至 900 的可變字重。為遵守保留字型名稱的規定，分割版本的內部字型名稱及 CSS 名稱均改為 Adventure Han TC。

分區以基本字元、網站介面字元及常用字為先。常用字的分組參考 Google Fonts 的 Noto Sans TC 繁體中文 Unicode 範圍，其餘依碼位排列。所有字形均來自上述 Adobe 字型。瀏覽器透過 [font-source.css](../font-source.css) 按需載入本站的分區檔案。
