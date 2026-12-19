> 本文件用于查看当前版本的更新说明；历史条目只记录发布当时的行为，不代表现行规则。现行规则见 `docs/duel-mode.md` 与 `docs/game-scoring.md`。

启梦 2.90

· 注册流程加固：支持邮箱验证码注册——服务端开启后，注册页签自动变成两步式（先发验证码，再输 6 位码建号）；服务端没开时仍是现在的一步式表单。
· 注册报错说得更准：邮箱或用户名重复会直接提示「已注册，直接登录」；尝试太频繁会按服务端返回的秒数换算成分钟，告诉你还要等多久。
· 修：注册完成后偶发「刷新就掉登录」。

QiMeng 2.90

· Registration hardening: email-code sign-up. If the server enables it, the sign-up tab turns into two steps (send a code, enter the 6-digit code, create the account); otherwise the current one-step form stays.
· Clearer sign-up errors: a taken email or username says "already registered, log in instead"; trying too often tells you how long to wait, based on the server's retry-after seconds.
· Fixed: occasional "signed out on refresh" right after registering.

启梦 2.89

· 修：联机对对碰的「用占位片交片」现在真的提交到服务端——服务端收下才清掉本机待交并提示「已交片，等其他人」；提交失败显示「提交失败，点此重试」，点一下只重发服务端那一半，单机局不受影响。
· 废纸篓顺序在刷新、重连后不再洗牌：按卡片实例固定排序，现玩、重放、本机存档、服务端桌面四条路给出同一个排列。
· 对对碰 6 段打完显示胜者卡：第 1 名与累计段分，并列写「并列第 1」，与实时排行榜共用同一本账。

QiMeng 2.89

· Fixed: online Creative Duel's "submit with a placeholder clip" now really submits — local pending clears only after the server accepts; failures show "Submit failed, tap to retry", retrying just the server half. Solo games unchanged.
· Trash order is stable after refresh and reconnect: cards sort by instance id across live play, replay, local save and the server table.
· After 6 segments, a winner card shows 1st place and total score ("tied for 1st" when tied), same ledger as the leaderboard.

启梦 2.88

· 创意对对碰：中途换设备、清掉数据或重进对局，当前这一段的桌面会恢复成你上次摆好的样子；旧段留下的记录不会盖掉现在的桌面。
· 摆卡上报更省：连续拖动卡片只发一次，交片时与交片一起提交，网络不稳也不容易丢桌面。
· 其余：稳定性与文案修正。

QiMeng 2.88

· Creative Duel: switching devices, clearing data, or rejoining mid-match restores the current segment's table the way you left it; stale records from earlier segments never overwrite it.
· Fewer seat updates: dragging cards in a row sends one, and the table also rides along with the clip you submit, so a weak connection is less likely to lose it.
· Also: stability and copy fixes.

启梦 2.87

· 打开 App 先进游戏加载页，可「以游客身份开始」一键进入；正式账号可用密码、邮箱验证码、手机号或第三方登录。
· 正式账号登录后直接进工坊大厅；视频流、创意工坊、我的收成大厅里的三扇门。
· 游客只能浏览视频：不能进对局，不给券与 AI 额度；升级为正式账号后自动进大厅。
· 工坊首屏两张主卡：经典对局（原经济玩法，原样保留）和创意对对碰。对对碰用自己的 40~50 张卡组打 6 段，每段 10 秒、抽 5 张；首段 1 场景 + 2 人物 + 2 道具，不够用「空白地图」「路人甲」等保底卡；换下的卡进废纸篓，没有金币、利息、商店和事件；支持 4/8 人联机匹配。
· 对局：顶栏与右上按钮并成一行，桌面可视带 157→205px（真机口径桌面占 101%，上一版 92%）；缝线卡位、实时排行榜；经典对局仍是 8 回合（前两回合为事件）与利息。
· 界面：底部导航只在首页 / 分区保留（去掉 +、工坊、我的）；创意工坊与我的改成横屏独立页。

QiMeng 2.87

· Game boot, one-tap guest; accounts sign in and land in the lobby (Video feed, Workshop, Me).
· Guests browse videos only — no matches, tickets or AI quota; upgrade leads to the lobby.
· Classic unchanged; Creative Duel: 6×10s, 40-50 deck, 5 cards/segment, first segment 1 scene + 2 characters + 2 props, no coins/interest/shop/events.
· Top bar on the button row (band 157→205px, 101% vs 92%), stitched slots, live leaderboard.
· Bottom nav only Home/Discover; Workshop/Me are landscape pages.

启梦 2.86

· 联机对局的结算验证与加固：服务端结算回包带上每段分数账本时，实时排行榜在联机对局里也会弹出，名次与分数按服务端下发的各段累计；同一份结算重复送达（轮询、重连、双方同时结算）不会重复计分，也不会重复弹窗。
· 老服务端不带这份账本时自动退回原来的联机结算屏，本机已累计的分数原样保留，一局都不会丢。
· 内部诊断只在调试环境中启用，正式安装包里不含任何调试开关（已解包核对）。

QiMeng 2.86

· Online-match settlement is verified: when the server's settlement carries a per-round score ledger, the live leaderboard opens in online matches too, ranked by each round's totals; duplicates (polling, reconnect) no longer double-count or re-open it.
· If an older server omits the ledger, the app falls back to the previous settlement screen and keeps accumulated scores.
· Internal diagnostics only run in debug builds; the production package has no debug switch (verified by unpacking it).

启梦 2.85

· 对局内的俯视机位改为按设备真实可视区现场解算：真机玩法面占比 80.5% → 92.34%，5 个卡位全部落在可视带内、上下溢出 0px；顶栏与底带各压薄 6px 换取可视区。
· 对局内标签字号统一最小 8px，修掉真机上被 WebView 抬字号后的不一致；构建期加扫描防回退。
· 商店里从铸卡师身上起手拖动不再被误判为点击：起手 8px 内才算点击，超过按环视处理（实测横拖 180px ⇒ yaw 6°，轻点仍拉近到 0.8m）。

QiMeng 2.85

· The in-match overhead camera is now solved live against the device's real visible area: play-area share on a real phone went 80.5% → 92.34%, all 5 card slots sit inside the visible band with 0px overflow top and bottom; the top bar and bottom band are each 6px thinner to win that space.
· In-match label text now has an 8px minimum everywhere, fixing the mismatch caused by WebView font inflation on real devices, with a build-time scan that stops it from regressing.
· In the shop, starting a drag on the card smith is no longer misread as a tap: only 8px of movement still counts as a tap, anything beyond orbits the view (measured: a 180px horizontal drag ⇒ yaw 6°; a light tap still zooms to 0.8m).

启梦 2.84

· 创意工坊的对局换成了实景房间：3D 房间改为高斯泼溅实拍（约 160 万点）；大厅与房间拆成两个场景，进大厅不再加载 24.8MB 的房间资产。
· 明月窗有了昼夜两套窗外景；点匹配会穿窗而过：画面化成点、点云廊、渐黑，然后进入匹配。
· 大厅界面重做：卡片桌游式排布、匹配中的呼吸光环、新的加载页；自带衬线与手写子集字体，不再依赖系统字体。
· 对局内：俯视桌面机位，商店里可以凑近看铸卡师；8 回合（前两回合是事件回合）；每回合 6 段 × 10 秒的片子按人物卡、道具卡、点赞、投票计分；实时排行榜与利息。
· 修：HUD 挡住桌面、选风格页没有退出入口、联机状态竞态、桌面左侧黑区。

QiMeng 2.84

· Workshop matches now play in a real room: the 3D room is rebuilt from a Gaussian-splat capture (~1.6M points), and the lobby and the room are separate scenes — entering the lobby no longer loads the 24.8MB room assets.
· The moon window now has day and night views; tapping match flies out through the window — the scene turns to points, a point-cloud corridor, fade to black, then matching.
· Lobby UI rebuilt: a card-table layout, a breathing halo while matching, a new loading page, and bundled serif/handwriting subset fonts.
· In a match: overhead table camera, zoom in on the card smith in the shop, 8 rounds (the first two are event rounds), 6 clips × 10 seconds per round scored by character cards, item cards, likes and votes, a live leaderboard and interest.
· Fixed: the HUD covering the table, no exit on the style picker, an online-state race, and the black area on the left of the table.
启梦 2.83

· 修：房主慢一步开回合时，客人不会再被拆成单机——现在会显示「房主还没开始这一回合，正在等…」，等到了自动继续；只有真连不上才会转单机，并且会说明原因。
· 修：对局结束后回到大厅，「最近一局回放」现在能直接打开刚打完的那一局（本机会留一份），不再提示「你不在这一局里了」。

QiMeng 2.83

· Fixed: when the host starts the round a moment late, guests are no longer dropped into a solo game — the room shows “waiting for the host to start this round…” and continues automatically; the solo fallback only happens on a real connection failure, with a clear reason.
· Fixed: after a match, “last match replay” in the lobby now opens the match you just played (a local copy is kept) instead of saying you are no longer in that room.
启梦 2.82

· 创意工坊多了一个新玩法：把 3D 铸卡桌面改成一局能打完的多人对局——横屏桌面、桌上 4 个角色位加 1 个场景位，从背包拖卡上去，写一句话就能出片。
· 大厅先选开局方式：4 人匹配、8 人匹配，或者建一间自定义房把房号发给朋友；也能逛公开房、以观战身份进去看别人打。
· 一局怎么打：每回合买卡、出片，然后全员一起看片、点赞、投票；点赞榜和投票榜合起来排名次，名次靠后扣血，100 血归零出局；每两个回合有一次三选一的策略事件。
· 每月 6 张游戏券：游戏里出片扣一张券，不扣 token；画首帧仍按 token 结算。
· 对局里能开设置（音量、画质、语言、操作提示、认输退出），打完能看战绩回放：每回合的片子都在，单机局也会存一份。
· 局内可以贴表情、贴自己的卡；第一次进大厅和对局会有九步引导，跟着做一局就懂了。

QiMeng 2.82

· The Workshop now has a new mode: the 3D card table became a full multiplayer match — landscape table with four character slots and one scene slot; drag cards from the bag and write one line to make a clip.
· The lobby offers 4-player matchmaking, 8-player matchmaking, or a custom room you can share by code; you can also browse public rooms and watch as a spectator.
· A round goes: buy cards, make your clip, then everyone watches, likes and votes together. Like and vote ranks combine into a final standing; the bottom ranks lose HP and 0 HP knocks you out, and every two rounds there is a three-way strategy event.
· Six game tickets a month: making a clip in-game spends one ticket instead of tokens; the first frame still bills tokens.
· In-match settings cover volume, quality, language, control hints and conceding; after the match you can replay it — every round's clip is there, and solo games are saved too.
· You can post stickers and your own cards in-match; a nine-step tutorial walks you through your first match.
启梦 2.81

· 新增「唱一段」：在「跟着做」里选一个人、写几句歌词（也可以让 AI 按主题写原创歌词）、挑一个曲风，AI 会把它唱出来——是唱，不是念白；每一句拖长尾音，带伴奏。
· 这个入口只在能出声的那一档出现；落下来就是一段普通的段，之后照样能改、能接着往下拍。

QiMeng 2.81

· New “Sing a verse” in Guided: pick a character, write a few lyric lines (or let the AI write original lyrics from a theme), choose a style, and the AI sings it — actually sings, not recites; each line holds its last note, with accompaniment.
· The entry only shows on tiers that produce audio; it lands as an ordinary segment you can still edit and build on.

启梦 2.80

· 创意工坊的「热门」改成按周轮换：热度按上架时间打折（一周减半），新分享的卡片、卡组每周都有机会排到前面，不再被老条目长期占着；热度数字本身不变。
· 模板市场多了两条官方节日模板：「立冬围炉」（递饺子）与「感恩餐桌」（举杯相碰），都是两个角色位，服务器上线、所有版本可见。
· 预告：11 月 24 日起 2.63 及更早的版本用的出图 / 出片模型停服，到时这些版本会被要求更新后才能继续用。

QiMeng 2.80

· “Hot” in the Workshop now rotates weekly: heat decays with listing age (halving each week), so newly shared cards and decks get a turn at the top instead of old entries holding it; the heat number itself is unchanged.
· Two official festival templates in the template market: “Winter Stove” (passing dumplings) and “Thanksgiving Table” (clinking glasses), both with two character slots; server-side, visible on every version.
· Heads-up: on Nov 24 the models used by 2.63 and earlier are retired; those versions will be asked to update first.

启梦 2.79

· AI 客服能查你本人的账：问到扣费、余额或退款时，服务器会读你本人最近的 token 流水，让小梦照着实际记录回答（只在你问的时候读，只看你自己的，不含任务号）。开场白里会说明这一点，隐私政策（设置页与官网）同步加了这一句。

QiMeng 2.79

· AI support can now check your own account: when you ask about charges, balance or refunds, the server reads your own recent token ledger so the answer follows your actual records (read only when you ask, only your own data, no task IDs). The greeting says so, and the privacy policy (Settings and website) has the matching sentence.

启梦 2.78

· 推演三套方案：AI 直接把剧情写成 2~3 个镜头（方案台上就是分镜表），出片照着切镜；推演只画每套的开头画面，承接上一段时一张不画，报价跟着少。
· 画设定帧时每张人物卡都带自己的形象图（原来只带第一张），同框的第二个人不再由 AI 自己编；一段最多带 4 张图。
· 首页「关注」页签在拉取时显示加载态；作品页的评论预览在还没取到时写「正在取」，不再先说「没有评论」。

QiMeng 2.78

· Story proposals: the AI now writes each plan as 2–3 shots (shown as a shot list), and the video cuts along them; proposals draw only the opening frame (none when continuing from the previous segment), so they cost less.
· Keyframes bring every character card’s picture (previously only the first), so the second person in a shot is no longer improvised; up to 4 pictures per segment.
· The Following tab shows a loading state while fetching; the comment preview says “loading” instead of “no comments” before it has the data.

启梦 2.77

· 模板作者奖励：别人套用你登记在服务器上的视频模板出片、公开发布满 24 小时还公开着，平台奖励你 token（每次多少、每天几次以 App 里那一句为准）；到账会有通知。
· AI 客服页底部的「转人工」在英文界面不再被挤成三行。

QiMeng 2.77

· Template author rewards: when someone makes a video with your server-registered template and keeps it public for 24 hours, the platform rewards you with tokens (amounts and daily limits are shown in the app); you get a notification when it lands.
· The “Talk to a human” link on the AI support page no longer wraps in English.

启梦 2.76

· 更新弹窗只写这一版改了什么、只显示你的界面语言；跳过的几版折起来；设置页多了「更新记录」。
· 首页：收藏改成金色五角星；右侧那列最下面换成转着的「做同款」碟片，全屏 / 转屏挪进长按菜单；长按菜单多了「不感兴趣」（点了这条不再出现，6 秒内可撤销）；点赞没记上会提示并能重试。
· 个人主页多一行「IP 属地」（境内到省、境外到国家 / 地区）。
· AI 客服：写明每问多少 token；装了人格用它的开场白；小梦能给「带我去」键和选项芯片；👎 之后能举报。
· 发布页「发布」键吸在底部、表单在前；画布的「完成视频」钉在底部不再被平移走；放大的形象图删前先确认；灰掉的时长 / 画幅写明原因；新手引导每步压短；按钮上的「炼 / 铸」改成「生成 / 做」，报错里不再出现服务商的名字。

QiMeng 2.76

· Update prompt: only this version, in your language; skipped versions fold away; “Update history” added in Settings.
· Home: collect is a gold star; a spinning Remix disc replaces the full-screen key (now in the long-press menu, with a new “Not interested”); failed likes say so.
· Profiles show an IP location line. AI support: price per question, persona greetings, “Take me to” button, option chips, 👎 reporting.
· Publish button pinned at the bottom; shorter onboarding; plainer buttons; no vendor names in errors.

启梦 2.75

· 做视频模板时，免费版被「白模」那两条路挡住，红字下面多了一行能点的「改用「只用文字 + 封面」」，点了直接去做文字模板（不用会员，做模板也不花 token）；那一屏底下原来指人去选「经典配方」的那句删了（那条路早就没有了）。
· 两句说错了的提示改成实话：对话正反打的三个机位画好之后画幅就定了（原来说「三个一起重画」能换画幅，其实换不了）；发布时不带卡组，别人照样能「做同款」，只是照着分段剧本做、不带你的卡（原来说不能做同款）。

QiMeng 2.75

· When making a video template on the free plan, the two blockout routes are locked — the red notice now has a link to “Text + cover only” instead, which needs no membership and costs no tokens to make. The old line pointing to “Classic recipe” (a route that no longer exists) is gone.
· Two hints now tell the truth: in shot/reverse-shot dialogue, the aspect is locked once the angles are drawn (“Redraw all three” doesn't change it); and publishing without the card deck still lets others Remix your video — from the segment scripts, without your cards.

启梦 2.74

· 手机返回键在剩下几处也是先关上面那一层：新手引导开着时按返回关掉引导、留在这一页（原来直接离开这一页）；「圈出要改的地方」那块画板开着时按返回先关画板；AI 客服「我的工单」里按返回回到对话。

QiMeng 2.74

· The back key now closes the top layer in the last few places too: with a new-user guide showing, back closes the guide and keeps you on the page (it used to leave the page); the "circle what to change" board closes first; in AI support's "My tickets", back returns to the chat.

启梦 2.73

· 手机返回键先关掉开着的那一层：评论框、底部弹出的各种面板、确认框、全屏都是按一下返回就关掉、留在原来的页面上（原来评论框开着时，收起键盘之后再按一次返回就直接离开了这一页）。正在提交、删除的那一会儿按返回不会关。

QiMeng 2.73

· The phone's back key now closes whatever is open on top first — the comment sheet, bottom panels, confirmation dialogs and full screen — and keeps you on the same page (with the comment sheet open, pressing back again after the keyboard closed used to leave the page). While something is being submitted or deleted, back won't close it.

启梦 2.72

· 作品详情页：全屏 / 转屏看的时候按手机的返回键只退出全屏，不再直接退出这一页（2.71 真机核对时发现）。
· 作品详情页写上弹幕一共多少条（原来条数多时只能写「N+」）；有人照这条做了同款时，下面多一块「照这条做的同款」，点进去就是那几条作品。
· 对工作流画布说「第2段换成 MiniMax」这类话时，不再被当成这一段的要求、把写好的要求整段换掉；会告诉你去本段设置里换。

QiMeng 2.72

· Video page: in full-screen or rotated view, the phone's back key now only leaves full screen instead of leaving the page (found while checking 2.71 on a real phone).
· The video page now shows the total number of bullet comments (it used to say “N+” when there were many); when other people have remixed the video, a “Remixes of this video” block lists them.
· Telling the workflow canvas something like “switch segment 2 to MiniMax” no longer replaces that segment's written prompt; it points you to the segment settings instead.

启梦 2.71

· 作品详情页重做：播放器铺满宽度，可以调倍速、开关弹幕、全屏 / 转屏看；标题下面一排点赞、评论、收藏、分享、举报；评论先露第一条，点开就是首页那个评论框（能回复、点赞、往下翻）；底部一直有「做同款」；往下是「做你自己的版本」（几段、多长、什么模型）、这位作者的更多作品和同分区的作品。
· 模板货架「再做一个视频模板」多了一种做法：只用文字 + 一张本地封面做模板（先存在这台手机上，要登录）。
· 白模模板：服务器更新之后新登记的模板会记下示例视频里每个人的神态，套用时照着演（惊讶、大笑这类在二次元素材上验过）。
· 卡片、卡组、模板与选模型的地方改写具体的出片模型名（按你所在的地区写；还没确认地区时只写档位名）。草稿 / 高清 / 电影级多了 MiniMax（海螺 H3）这一家，档位那一排上面可以选 Seedance 或 MiniMax（境内第一次选 MiniMax 会先说明照片和提示词会交给境外服务器处理）。
· 出片提交时遇到「参考图没拉到」，自动等 20 秒再交一次（那一发没受理、没扣钱），不用自己再点。
· AI 客服：字幕跟着正在念的那一句走；遇到危机话题会弹出求助卡；英文界面点看板娘念英文，同一句在这次打开客服页期间只合成、只扣一次；多了三段动作；人格市场里别人的人格可以举报；上传 Live2D 形象时第 ⑤ 步试跑会照实说哪些动作动了、哪些没动。
· 分区页滑到顶时搜索栏不再挡住「浏览分区」，几个全屏页面的顶栏在刘海屏上也不再往下溢出。

QiMeng 2.71

· The video detail page is redesigned: a full-width player with playback speed, bullet comments on / off and full-screen / rotate; a row of like, comment, save, share and report under the title; the first comment is shown and tapping it opens the same comment sheet as the home feed (reply, like, load more); “Remix” stays pinned at the bottom; further down are “Make your own version” (segments, length, model), more from this creator and more from the same category.
· “Make another video template” in the template shelf now has a text option: a template made from text plus a local cover image (saved on this phone for now; sign-in required).
· Blockout templates: once the server is updated, newly registered templates remember each person's expression in the example video and keep it when applied (surprise and laughter were verified on anime footage).
· Cards, decks, templates and model pickers now name the actual video model (by your region; before the region is known they show only the tier name). Draft / HD / Cinematic now also come from MiniMax (Hailuo H3): a switch above the tier row picks Seedance or MiniMax (in mainland China, the first time you pick MiniMax it explains that photos and prompts are processed on servers outside mainland China).
· When a submission fails because a reference image couldn't be fetched, the app waits 20 seconds and resubmits once by itself (that attempt was not accepted or charged).
· AI support: subtitles follow the sentence being spoken; a help card appears for crisis topics; tapping the mascot in the English UI speaks English, and the same line is synthesized and charged only once per visit to the support page; three new motions; other people's personas in the persona market can be reported; the Live2D upload trial in step ⑤ now reports honestly which motions moved and which didn't.
· On the Discover page the search bar no longer covers “Browse categories” when scrolled to the top, and several full-screen headers no longer overflow on notched phones.
启梦 2.70

· 自定义一段时挂了示例视频，出片默认会要求模型不复刻示例视频里的水印、台标、账号名与字幕（示例视频块里有「去掉示例视频里的水印 / 台标」开关，可关）。高清档对照验过：不加这句，角标和账号名会原样搬进成片；加了就没有。电影级本来就不照搬示例画面。仍不是硬保证，台标固定在角上时传之前裁掉最稳。

QiMeng 2.70

· When a custom segment carries an example video, generation now asks the model by default not to reproduce the example video's watermarks, logos, account names or subtitles (a “Remove watermarks / logos” switch in the example-video block can turn it off). Verified on the HD tier: without the line the corner badge and account name were copied into the output; with it, they were gone. The cinematic tier does not copy the example footage anyway. Still not a hard guarantee — crop a fixed corner logo before uploading to be safe.
启梦 2.69

· 工作流画布上也按 2.68 那套改了：一段出好片之后「重新生成」退成次级键、价钱用 ⚡ 价签；套模板 / 自选卡片 / 自定义 / 直出四个页签、「加一段」里每种做法、存草稿 / 工坊 / 设置等十几处 emoji 换成线性图标，与工坊那一面一致。
· 首页冷启动在网慢的时候先显示「正在取作品…」，不再先闪一下「还没有作品」。

QiMeng 2.69

· The workflow canvas now matches the 2.68 pass: after a segment is done, “Regenerate” becomes a secondary button with the ⚡ price tag; the four lane tabs, every method in “Add a segment”, and a dozen emoji (save draft, workshop, settings…) are line icons, consistent with the workshop view.
· On a slow connection the home feed shows “Loading works…” on cold start instead of briefly flashing “No works yet”.
启梦 2.68

· 界面按《Refactoring UI》二十条走查了一遍：按钮主次更清楚（一段出好片之后「去下一段」才是主键、市场卡片的实心键改淡、做同款用招牌字形而不是 ⚡）；评论与首页的作者名有了字重；报错一律玫瑰色、提示一律左侧色条加图标；首页芯片、登录页链接、剪辑页播放键等的点击热区放大。
· 设置页、客服页、创作中心、剪辑工具条、静音键上的 emoji 全部换成线性图标，三台手机不再三个样。
· 搜索框、空状态、头像尺寸、价签（⚡12k）统一；套餐里只有「推荐」那一档是主键；评论的删除 / 举报 / 拉黑收进「⋯」；发布页的内容声明挪到发布键上面。
· 几处把服务器内部说法写上屏的文案改成人话（「这台服务器还没有 … 接口」→「… 功能还没上线」）；制作过程页离线时说「需要联网」，不再露出配置项的名字。
· 浮层与底部停靠栏有了自己的底色；外接键盘 / 遥控时有焦点环。

QiMeng 2.68

· A UI pass against the twenty Refactoring UI rules: clearer button priority (after a segment is done, “next segment” is the primary action; market card buttons are tinted; remix uses its own glyph instead of ⚡); author names carry weight in comments and on the feed; errors are consistently rose and hints get a side bar plus icon; bigger tap areas on feed chips, login links and the cut-page play button.
· Every emoji icon in settings, support, the creator center, the cut toolbar and the mute button is now a line icon, so it looks the same on every phone.
· Search fields, empty states, avatar sizes and price tags (⚡12k) are unified; only the recommended plan is a primary button; delete / report / block on comments sit behind “⋯”; the AI declaration on the publish page moved above the publish button.
· Several messages that leaked server wording now speak plainly (“this server has no … endpoint” → “… isn't available yet”); the making-of page says it needs a connection when offline instead of showing a config variable name.
· Floating panels and bottom docks have their own surface colour; a focus ring shows for external keyboards and remotes.
启梦 2.67

· 提取模板窗一打开就显示圆点进度条，不再等确认服务器支持之后才出现。

QiMeng 2.67

· The template extractor now shows its dot progress bar as soon as it opens, instead of waiting for the server capability check.
启梦 2.66

· 圆点进度条的三处细节：上传 Live2D 模型发布成功后一排圆点全部实心；制作人格时点当前那一步的圆点也能回到页首；自己传图做卡片在选卡种那一屏不再提前显示「真人」这一步。

QiMeng 2.66

· Three details on the dot progress bar: after a Live2D model is published all dots are filled; in persona creation, tapping the current step's dot scrolls to the top too; when making a card from your own image, the "Real person" step no longer shows while you are still choosing the card type.
启梦 2.65

· 涉及多个步骤的功能（跟着做的几个向导、铸段窗、铸卡窗、自己传图做卡片、上传 Live2D 模型、制作人格、建课、提取模板，以及剧本 → 分镜 / 按主题改写 / 一键成片三张面板）屏幕上方统一加了圆点进度条：做完的实心、当前这一步的圆圈放大，每颗下面写着这一步是什么；切步时平滑过渡。
· 首页与提取模板窗在开发构建里的两处生命周期判断修正，正式包行为不变。

QiMeng 2.65

· Multi-step features (the guided wizards, the segment and card forges, Upload-your-own-image cards, Live2D model upload, persona creation, course creation, template extraction, and the Script → Shots / Theme rewrite / Auto-edit panels) now show a dot progress bar at the top: finished steps are filled, the current one is enlarged, and each dot is labelled with its step; switching steps animates smoothly.
· Two lifecycle checks on Home and in the template extractor were corrected for development builds; release builds are unchanged.
启梦 2.64

· 安全更新：修复 App 内置网页组件（Capacitor）的一个高危漏洞，请尽快更新。
· 创意工坊改成两层：第一层是市场，一个搜索框按卡片 / 卡组 / 模板 / 工作流找，不登录也能逛；自己的东西和三个造卡入口在「我的仓库」里。
· 模板货架顶上多了「创建属于你的视频模板」入口（做过模板之后缩成一行）。
· 首页：按住屏幕两侧临时 2 倍速，松手恢复；按住中间弹出「更多操作」（倍速、清屏 / 转屏观看、保存到本地、举报）；双击点赞不再顺手把视频停住；右上角多了搜索；点赞、评论数按「万」显示。
· 分区：搜索框钉在顶上，点进去先看到搜索历史和近期热播；分区最前面加了「全部」；作品卡片重新排版。
· 「我的」：头像后面加了一条品牌带；草稿改用笔标记（锁只表示仅自己可见）；访客主页可以拉黑；往下滚时页签不再被顶栏压住一截。
· 发弹幕、写评论时右侧那一列按钮暂时收起，不再被键盘顶出屏幕。
· 第三方登录（Google / GitHub）：取消授权或登录失败会回到 App，用界面语言说明原因；登录前要去的页面，登录后接着去。
· 对话正反打：过肩镜头多画一个人的情况少了很多；三个机位画完 AI 会各看一遍（每张多一次看图的钱），可疑的那张会标出来，由你决定要不要重画。
· 延长与示例视频出片的报价改按方舟「含输入视频的最低用量」计算。
· AI 客服按界面语言作答；更新失败的提示按界面语言显示；剪辑页统一叫「合成」；几处小字调亮了一档。

QiMeng 2.64

· Security update: fixes a critical vulnerability in the app's built-in web component (Capacitor). Please update soon.
· The Workshop now has two layers: the first is the market — one search box across cards, decks, templates and workflows, no sign-in needed to browse; your own items and the three card-making entries live in "My Library".
· The template shelf now starts with a "Create your own video template" entry (it shrinks to one line once you've made one).
· Home: hold either side of the screen for 2× until you let go; hold the middle for "More options" (speed, clear-screen / rotate to watch, save to device, report); double-tap to like no longer pauses the video; search is now at the top right; like and comment counts are abbreviated (12.3K).
· Discover: the search box stays pinned, and tapping it shows your search history and recently popular videos first; an "All" category comes first; video cards have a new layout.
· Me: a brand band behind your avatar; drafts are marked with a pen (the lock only means "only you can see it"); you can block someone from their profile; the tab row no longer slides under the header when you scroll.
· While writing a bullet comment or a comment, the right-hand buttons step aside instead of being pushed off the top by the keyboard.
· Third-party login (Google / GitHub): cancelling or a failed login returns to the app with the reason in your interface language, and you land on the page you were heading to.
· Shot / reverse shot: over-the-shoulder shots add an extra person much less often; after drawing, the AI looks over each of the three angles (one extra image check per angle) and flags anything suspicious for you to redraw if you want.
· Extend and example-video renders are now quoted using Ark's minimum billed input length for video input.
· The AI support assistant answers in your interface language; update failures are explained in your interface language; the editor consistently says "merge"; some small text is brighter.

启梦 2.63

· 请尽快更新：11 月 24 日方舟停服一批模型。这一版出图「速写」换成同系列的新型号（画风接近、细节更多），「定妆」档撤掉（原来定妆出的卡照旧能用），「现做一个主角」改用精绘。「极速」「标准」两档到那天会自动收起。
· 以后遇到必须更新的版本，App 会直接提示、关不掉，但一定留着官网与 GitHub 两个下载源。
· 剪辑页配音现在真的免费：每个账号每天 1,000 字；放不下的那一句跳过，其余照配。
· 删草稿、删段不再先问一句：删掉之后 6 秒内可以「撤销」（花过钱的段仍要点两下）。
· 出错不再整页白屏：哪一块没画出来只换那一块，带「重载这一块」与「回首页」。
· 第三方登录（Google / GitHub）回到 App 那一步加了核对：不是本机刚发起的登录链接一律忽略。
· 工作流画布多了缩小 / 恢复 1:1 / 放大三颗键；首页进度条支持读屏与键盘调整；「加一段」被拒时先说原因。
· 真人档出片：请求超时、取件没回包都说清钱有没有扣；取件没回包的那一发稍后可以「取回」。
· 九宫格分镜：整组被拒或一张没出时，上一组画面摆回去，逐格说原因。
· 登录页勾选框改成方的、注册入口摆出来；设置页分组；「我的」页页签加名字；剪辑页「下一步」改成「合成并去发布」，取消 / 失败的提示也统一叫「合成」。
· 返回键：从链接冷启动进来再按返回不再白屏；出片完成的提示回到开炉的那一面（工坊或画布）。
· 自更新：清单不完整时不下不装。
· 修复：注册时昵称没存上会当场说；出图被模型拒绝时说人话；草稿满 20 条清掉最旧一条时会提示；小字说明调亮了一档。

QiMeng 2.63

· Please update: Ark retires a batch of models on November 24. This version switches the "Sketch" image model to its successor in the same family (similar style, finer detail), retires the "Studio" tier (cards made with it keep working), and "Make a lead now" uses "Fine" instead. The "Fast" and "Standard" video tiers disappear that day.
· When a future version is mandatory, the app says so and can't be dismissed, but always keeps two download sources (website and GitHub).
· Editor voiceover is now really free: 1,000 characters per account per day; a line that doesn't fit is skipped, the rest still get voiced.
· Deleting a draft or a segment no longer asks first: you get 6 seconds to "Undo" (segments that cost money still need two taps).
· Errors no longer blank the whole page: only the block that failed is replaced, with "Reload this block" and "Go home".
· Third-party login (Google / GitHub) now checks the return into the app: a login link this device didn't just start is ignored.
· The workflow canvas has zoom out / 1:1 / zoom in buttons; the home progress bar works with screen readers and the keyboard; "Add a segment" explains first when it's refused.
· Real-person tier: timeouts and a missing reply when fetching the file say whether tokens were charged; that render can be recovered later.
· Storyboard grid: when a set is refused or a panel fails, the previous set comes back and each panel explains why.
· Login page checkboxes are square and sign-up is visible; settings are grouped; profile tabs have names; the editor's "Next" is now "Merge & go to publish", and its cancel / failure messages match.
· Back button: no more blank screen when returning after a cold start from a link; the render-done pill returns to the side you started from (Studio or canvas).
· Self-update: an incomplete manifest is neither downloaded nor installed.
· Fixes: a nickname that didn't save at sign-up is reported right away; image refusals are explained in plain words; a notice when the oldest draft is removed past the 20-draft limit; small helper text is one shade brighter.

启梦 2.62

· 请尽快更新：服务端从今天起按下面的新规则走；旧版 App 里没有「草稿」档，额度和退款的说法也还是旧的。
· 免费版改了：没付过钱的账号，出片只能用「极速」和新的「草稿」档；标准、高清、电影级（含样片）、真人档，以及参考视频、片段重拍、延长，目前只对付费账号开放。免费额度改成新人一次 170,000（进 add-on，不过期）+ 每天补 2,000 套餐 token（最多攒到 14,000），不再每月发 300,000。已有账号不补发新人额度；之前剩下的免费额度原样保留，用到 14,000 以下才开始每天补。
· 套餐额度调整，价格不变：标准套餐 ¥30/月 改为 1,660,000（原 2,000,000），专业套餐 ¥98/月 改为 5,800,000（原 8,000,000）。
· 新档「草稿」：和「高清」同一个模型，480p，更省 token；能直接用素材卡的形象图出片，出片带 AI 生成的环境音。
· 电影级可以「先出样片」：先出一条 480p 样片，满意再把同一份样片定稿成 1080p（画面、动作、声音照样片），样片出来之后约 7 天内可以定稿。1080p 成片存好时会转成通用格式，转好之前（一般几分钟）个别手机可能只有声音。
· 失败退 token：从今天起提交的出片，受理之后如果生成方明确说失败、取消或过期，这一发的 token 自动退回（白模化、3D 建模同样）；退款时你不在 App 里，消息页会通知你。没等到结果的那一发不算失败，照旧用「取回」领回来、不再花钱。出片前已经画好的画面会留在方案上，重试不再收这几张的钱。
· 「极速」「标准」两档用的模型 11 月 24 日停服，到时这两档会自动收起。
· 加一段改成先选出片模型、再挑做法，每种做法都是固定几步。新做法：参考图直出、主角定妆 · 多镜头、九宫格分镜（写一场戏，AI 写成分镜并画出整组画面，挑几格、每格一段）、对话正反打（两个人一句一段，按卡上的声音说）、特效同款（12 种）。当前模型上用不了的做法不摆出来，并说明换到哪一档就有。
· 已出片的段多了「修这一段」：片段重拍（可以只改其中几秒，重拍出声，上一版可以还原；高清、电影级）、往后延长（电影级出的最后一段往后接几秒，接出来的是新的一段）。高清现在也能用示例视频出片。
· 自选卡片 / 自定义：出片前能看到「参考清单」（模型会收到哪几张图、各是第几张）；每段可以加最多 3 张临时参考图，在句子里写 @名字 点它；首尾帧在出片前可以一句话改、或圈出一处再改；成片回看里「截这一帧」可以给还没出片的段用；一段可以写成分镜表（最多 4 个镜头加台词，带声音样本的人物卡按自己的声音说；模型偶尔仍会把台词画成字幕）。
· 段时长放开：高清最长 15 秒、电影级最长 30 秒（越长越贵）。
· 修复：工坊方案台里选定的那一套、铸段窗那一格和放大看时，首尾帧显示不出来；多镜头的段补画结束画面时，不再画成带台词的分镜拼图。

QiMeng 2.62

· Please update: from today the server follows the new rules below. Older versions have no “Lite” tier and still describe tokens and refunds the old way.
· Free plan changes: accounts that have never paid can now generate video only on “Fast” and the new “Lite” tier; Standard, HD, Cinematic (including preview drafts), Real-person, reference videos, Reshoot and Extend are open to paid accounts only for now. The free allowance is now 170,000 tokens once when you join (add-on, never expires) plus 2,000 plan tokens a day (saving up to 14,000), instead of 300,000 a month. Existing accounts don't get the join bonus; whatever free tokens you have left stay, and the daily top-up starts once you're below 14,000.
· Plan allowances changed, prices unchanged: the Standard plan (¥30/month) now gives 1,660,000 tokens (was 2,000,000) and the Pro plan (¥98/month) 5,800,000 (was 8,000,000).
· New “Lite” tier: the same model as “HD” at 480p, cheaper; it can render straight from card images and adds AI ambient sound.
· “Cinematic” can render a preview draft first: a 480p preview, and if you like it, finalize the same preview at 1080p (picture, motion and sound follow the preview) within about 7 days. The 1080p video is converted to a common format when it's saved; until that finishes (usually a few minutes) a few phones may play sound only.
· Refunds for failed renders: for renders submitted from today, if a render was accepted and the provider then says it failed, was cancelled or expired, its tokens come back automatically (blockout and 3D modeling too); if you weren't in the app at the time, you get a notification. A render you just didn't get a result for isn't a failure — “Recover” it as before, at no extra charge. Frames already drawn for a failed render stay on the plan, so a retry doesn't charge for them again.
· The models behind “Fast” and “Standard” shut down on November 24; those two tiers will disappear then.
· Adding a segment now starts with picking the video model, then an approach, each a fixed few steps. New approaches: Reference images, direct; Lead first · multi-shot; Storyboard grid (write a scene, AI turns it into a storyboard and draws the whole set; pick panels, one segment each); Shot / reverse shot (two people, one line per segment, in each card's voice); Effect presets (12). Approaches that don't work on the chosen model are hidden, with a note on which tier has them.
· Rendered segments get “Fix this segment”: Reshoot (optionally just a few seconds; with sound; the previous version can be restored; HD and Cinematic) and Extend (continue the last Cinematic segment by a few seconds as a new segment). HD can now also render from an example video.
· Pick cards and Custom: “References” shows which images the model will get and in what order; add up to 3 extra reference images per segment and @mention them in your text; edit the first or last frame before rendering with a sentence or by circling a spot; “Capture frame” in playback grabs a frame for a segment not yet rendered; write a segment as a shot list (up to 4 shots plus lines; cards with a voice sample speak in their own voice — the model may still occasionally burn lines in as subtitles).
· Longer segments: HD up to 15 seconds, Cinematic up to 30 (longer costs more).
· Fixed: in Studio, the chosen plan, the segment slot and the enlarged view sometimes showed no first or last frame; multi-shot segments no longer get an end frame drawn as a storyboard collage with dialogue.
