/**
 * Vietnamese translation of every sentence the server produces. Each key is the English sentence in
 * the code, with its variables replaced by {0}, {1}... in order of appearance.
 *
 * test/unit/i18n.test.ts reads the source code and fails when a sentence is missing here.
 */
export const SERVER_VI: Record<string, string> = {
  // ---------- Requests and session ----------
  'Invalid address': 'Địa chỉ không hợp lệ',
  'Invalid request data ({0})': 'Dữ liệu gửi lên không hợp lệ ({0})',
  'Invalid request': 'Yêu cầu không hợp lệ',
  'Error: {0}': 'Lỗi: {0}',
  'Not allowed': 'Không được phép',
  'Not found': 'Không tìm thấy',
  'Host not allowed': 'Host không được phép',
  'Origin not allowed': 'Origin không được phép',
  'Blocked a request from another website': 'Yêu cầu từ website khác bị chặn',
  'Your session has expired. Reload the page.': 'Phiên làm việc đã hết hạn, hãy tải lại trang',

  // ---------- Vault and wallet keys ----------
  'Unlock the vault before adding keys': 'Hãy mở khóa kho ví trước khi thêm khóa',
  "This wallet's private key is not in memory. Unlock the vault or import it again.":
    'Private key của ví không có trong bộ nhớ. Hãy mở khóa hoặc import lại.',
  'Unlock the vault before changing API keys': 'Hãy mở khóa kho ví trước khi đổi API key',
  'An encrypted vault already exists': 'Kho mã hóa đã tồn tại',
  'Too many wrong passwords. Try again in {0} s.': 'Sai mật khẩu nhiều lần. Thử lại sau {0} giây.',
  'Vault data is corrupted at {0}': 'Dữ liệu kho ví bị hỏng tại {0}',
  'No encrypted vault has been created': 'Chưa tạo kho mã hóa',
  'Wrong password': 'Mật khẩu không đúng',
  'The password must have at least {0} characters': 'Mật khẩu phải có ít nhất {0} ký tự',
  'The password is too simple': 'Mật khẩu quá đơn giản',
  'Unlock the vault before importing': 'Hãy mở khóa kho ví trước khi import',
  'Unlock the vault first': 'Hãy mở khóa kho ví trước',
  'Enter exactly one private key': 'Hãy nhập đúng một private key',
  'This wallet has no private key in memory': 'Ví này chưa có private key trong bộ nhớ',
  'Another copy of the app is using this data folder': 'Một bản khác của ứng dụng đang dùng thư mục dữ liệu này',

  // ---------- Import private keys ----------
  'This is a wallet address, not a private key': 'Đây là địa chỉ ví, không phải private key',
  'This looks like a seed phrase. The app only accepts one private key per wallet, never a seed phrase':
    'Trông giống seed phrase. Ứng dụng không nhận seed phrase, chỉ nhận private key từng ví',
  'A private key must have exactly 64 hex characters (this line has {0})':
    'Private key phải có đúng 64 ký tự hex (dòng này có {0})',
  'No valid private key found (64 hex characters)': 'Không tìm thấy private key hợp lệ (64 ký tự hex)',
  'This line has more than one private key. Use one key per line':
    'Dòng có nhiều private key. Mỗi dòng chỉ được một khóa',
  'Private key is outside the valid secp256k1 range': 'Private key nằm ngoài phạm vi hợp lệ của secp256k1',
  'This private key is public or easy to guess, so anyone could take the funds. Import refused':
    'Đây là private key công khai/dễ đoán, ai cũng có thể rút tiền. Từ chối import',
  'The address on this line does not match the private key': 'Địa chỉ ghi trong dòng không khớp với private key',
  'You can import at most {0} lines at a time': 'Mỗi lần chỉ import tối đa {0} dòng',

  // ---------- Settings ----------
  'Invalid setting ({0}): {1}': 'Cài đặt không hợp lệ ({0}): {1}',
  'Must be a decimal number that is not negative': 'Phải là số thập phân không âm',
  'Gwei allows at most 9 decimal places': 'Gwei tối đa 9 chữ số thập phân',
  'The minimum gas price must be greater than 0': 'Giá gas tối thiểu phải lớn hơn 0',
  'The minimum gas price is higher than the maximum gas price': 'Giá gas tối thiểu đang lớn hơn giá gas tối đa',
  'You cannot {0} while a batch is running': 'Không thể {0} khi đang có đợt giao dịch chạy',
  'change the RPC': 'đổi RPC',
  'change settings': 'đổi cài đặt',
  'delete wallets': 'xóa ví',
  'add a network': 'thêm mạng',
  'remove a network': 'gỡ mạng',
  'change the network': 'đổi mạng',
  'change the Master Gas Wallet': 'đổi Master Gas Wallet',
  'remove the Master Gas Wallet': 'gỡ Master Gas Wallet',

  // ---------- Network and RPC ----------
  'Network {0} is not supported': 'Mạng {0} không được hỗ trợ',
  'This network is not supported': 'Mạng không được hỗ trợ',
  'Local simulated chain': 'Chuỗi giả lập local',
  'This page may only contact its fixed list of servers. Allow your own networks first':
    'Trang này chỉ được liên hệ với danh sách máy chủ cố định. Hãy cho phép mạng tự thêm trước',
  'This RPC serves {0}, which is already in the list. To use this RPC there, add it in Settings':
    'RPC này là của mạng {0}, đã có trong danh sách. Muốn dùng RPC này cho mạng đó, hãy thêm trong Cài đặt',
  'You can add at most {0} networks': 'Chỉ thêm được tối đa {0} mạng',
  'Only networks you added can be removed': 'Chỉ gỡ được mạng do bạn tự thêm',
  'This network still has unfinished transactions. Finish or cancel them first':
    'Mạng này còn giao dịch chưa xong. Hãy hoàn tất hoặc hủy trước',
  'The selected network has changed. Reload the page and save again': 'Mạng đang chọn đã đổi. Hãy tải lại trang rồi lưu lại',
  'Enter a name for the network': 'Hãy nhập tên mạng',
  'The coin symbol must have 1 to 12 letters or digits, for example ETH': 'Ký hiệu coin phải có 1 đến 12 chữ cái hoặc chữ số, ví dụ ETH',
  'The block explorer must be an https:// address': 'Block explorer phải là địa chỉ https://',
  'Could not connect to this RPC: {0}': 'Không kết nối được RPC này: {0}',
  'This address did not answer like the RPC of an EVM network': 'Địa chỉ này không trả lời như RPC của một mạng EVM',
  'This network calculates its fees in a way the app cannot predict, so it is not supported':
    'Mạng này tính phí theo cách ứng dụng không dự đoán được nên không được hỗ trợ',
  'The network did not report its layer 1 fee, try again later': 'Mạng không trả về phí layer 1, hãy thử lại sau',
  'Could not connect to any RPC: {0}': 'Không kết nối được RPC: {0}',
  'no RPC configured': 'chưa cấu hình RPC',
  'connection closed': 'đã ngắt kết nối',
  'invalid url': 'url không hợp lệ',
  'Invalid RPC URL': 'RPC URL không hợp lệ',
  'RPC {0} must use https://': 'RPC {0} phải dùng https://',
  'The RPC URL must not contain user:password': 'RPC URL không được chứa user:password',
  'No RPC is available to broadcast the transaction': 'Không có RPC nào khả dụng để broadcast',
  'Wrong network: the RPC returned chain ID {0}, expected {1}': 'Sai mạng: RPC trả chain ID {0}, cần {1}',
  'Wrong chain ID': 'Sai chain ID',
  'Invalid chainId': 'chainId không hợp lệ',
  'Use broadcast()': 'Dùng broadcast()',
  'HTTP {0}, the response is not JSON': 'HTTP {0}, phản hồi không phải JSON',
  'HTTP {0}, the response has no result': 'HTTP {0}, phản hồi thiếu result',
  'Unknown RPC error': 'Lỗi RPC không rõ',

  // ---------- Tokens and balance scan ----------
  'Wallet not found': 'Không tìm thấy ví',
  'Invalid contract address': 'Contract address không hợp lệ',
  'This address is not a smart contract on the selected network':
    'Địa chỉ này không phải smart contract trên mạng đang chọn',
  'The contract has no valid decimals(), so it is not a token':
    'Contract không có decimals() hợp lệ nên không phải token',
  'Unnamed': 'Không tên',
  'A balance scan is running, please wait': 'Đang quét số dư, vui lòng chờ',
  'Preparing': 'Chuẩn bị',
  'Failed': 'Lỗi',
  'Done': 'Hoàn tất',
  'Loading popular tokens': 'Nạp token phổ biến',
  'Looking for tokens with {0}': 'Khám phá token qua {0}',
  'Checking the {0}': 'Đối chiếu {0}',
  'Finding tokens with {0}': 'Tìm token qua {0}',
  'Listing every token in the wallets with {0}': 'Liệt kê mọi token trong ví qua {0}',
  '{0}: waiting {1} s because the free source allows 20 wallets per minute':
    '{0}: tạm chờ {1} giây vì nguồn miễn phí giới hạn 20 ví mỗi phút',
  'Reading on-chain balances': 'Đọc số dư on-chain',
  'Updating prices': 'Cập nhật giá',
  'Tokens that could not be read: {0} (keeping the old balances)': 'Không đọc được {0} token (đang giữ số dư cũ)',
  'External data sources are off, so less common tokens will not appear on their own. Turn them on in Settings, under Find tokens in wallets.':
    'Nguồn dữ liệu bên ngoài đang tắt nên token ít phổ biến sẽ không tự hiện ra. Bật lại trong Cài đặt, mục Tìm token trong ví.',
  '{0} returned only {1} tokens for wallet {2}. Some tokens may be missing.':
    '{0} chỉ trả {1} token cho ví {2}, có thể còn token chưa hiện.',
  '{0} failed for {1}/{2} wallets: {3}': '{0} lỗi ở {1}/{2} ví: {3}',
  'Could not check the {0}: {1}': 'Không đối chiếu được {0}: {1}',
  'PancakeSwap token list': 'danh sách token PancakeSwap',
  'Uniswap token list': 'danh sách token Uniswap',
  'CoinGecko token list': 'danh sách token CoinGecko',
  'Only well-known tokens are found on {0} without an API key. To find all of them, enter a Moralis or Ankr API key in Settings, or add a contract address on the Token portfolio page.':
    'Khi chưa có API key, trên mạng {0} chỉ tìm được các token phổ biến. Để tìm đủ, hãy nhập API key Moralis hoặc Ankr trong Cài đặt, hoặc thêm contract address ở trang Danh mục token.',
  'Only well-known tokens are found on {0}. If a token is missing, add its contract address on the Token portfolio page.':
    'Trên mạng {0} chỉ tìm được các token phổ biến. Nếu thiếu token nào, hãy thêm contract address của nó ở trang Danh mục token.',
  'This contract is {0} itself in the form of a token. Transfer {1} instead':
    'Contract này chính là {0} dưới dạng token. Hãy chuyển {1} thay thế',
  'Wallets not yet checked for new tokens: {0}. The free quota of {1} is used up (100 wallets per hour). Click Scan tokens again in about {2} min to continue, or enter a free {3} API key in Settings to scan everything in one go.':
    'Còn {0} ví chưa tìm token mới vì đã hết lượt miễn phí của {1} (100 ví mỗi giờ). Bấm Quét token lại sau khoảng {2} phút để làm tiếp, hoặc nhập API key {3} miễn phí trong Cài đặt để quét một lần.',
  'Wallets with {0} tokens or more: {1}. The free version of {2} returns only {3} tokens per wallet, so some tokens without a price may be missing. Enter a free {4} API key in Settings to get up to 1,000 tokens per wallet.':
    '{1} ví có từ {0} token trở lên. Bản miễn phí của {2} chỉ trả {3} token mỗi ví nên một số token không có giá có thể chưa hiện. Nhập API key {4} miễn phí trong Cài đặt để lấy tới 1.000 token mỗi ví.',
  '{0}: the API key is invalid or has no permission': '{0}: API key không hợp lệ hoặc không có quyền',
  '{0}: rate limit exceeded': '{0}: vượt giới hạn tốc độ',
  'Binance Web3: rate limit exceeded': 'Binance Web3: vượt giới hạn tốc độ',
  'Binance Web3: error code {0}': 'Binance Web3: mã lỗi {0}',
  'unknown error': 'lỗi không rõ',
  'error': 'lỗi',
  'Could not get prices from DefiLlama ({0})': 'Không lấy được giá từ DefiLlama ({0})',
  'Could not get prices from DexScreener ({0})': 'Không lấy được giá từ DexScreener ({0})',

  // ---------- Checks before a transfer ----------
  'Invalid amount. Enter a positive number and use a dot for decimals':
    'Số lượng không hợp lệ. Hãy nhập số dương, dùng dấu chấm cho phần thập phân',
  'This transaction asks for {0} gas, above the safety limit of {1}. The contract may be designed to burn your coins':
    'Giao dịch này đòi {0} gas, vượt mức an toàn {1}. Contract có thể được tạo ra để đốt coin của bạn',
  'The private key of the destination wallet is public, so anyone can take the assets as soon as they arrive':
    'Ví đích có private key công khai, ai cũng có thể rút tài sản ngay khi vừa chuyển tới',
  'The private key of this wallet is publicly known and cannot be used on a network with real assets':
    'Private key của ví này là khóa công khai, không dùng được trên mạng có tài sản thật',
  'The private key of the Master Gas Wallet is publicly known and cannot be used on a network with real assets':
    'Private key của Master Gas Wallet là khóa công khai, không dùng được trên mạng có tài sản thật',
  'This line contains a seed phrase. The app does not need it: remove it from the file and import again':
    'Dòng này có chứa seed phrase. Ứng dụng không cần seed phrase, hãy xóa nó khỏi file rồi import lại',
  'This label looks like a seed phrase or a secret key. Labels are stored unencrypted, so they must not contain one':
    'Nhãn này giống seed phrase hoặc khóa bí mật. Nhãn được lưu không mã hóa nên không được chứa nội dung đó',
  'The app could not check whether the previous transaction reached the network. Try again when the RPC is stable.':
    'Chưa kiểm tra được giao dịch trước đó đã vào mạng hay chưa. Hãy thử lại khi RPC ổn định.',
  'This token supports at most {0} decimal places': 'Token chỉ hỗ trợ tối đa {0} chữ số thập phân',
  'The network gas price ({0} gwei) is above your limit ({1} gwei)':
    'Giá gas mạng ({0} gwei) vượt trần đã đặt ({1} gwei)',
  '{0} is not a valid address': '{0} không hợp lệ',
  '{0} has a wrong checksum, a character may have been mistyped': '{0} sai checksum, có thể đã bị gõ nhầm ký tự',
  'The destination wallet': 'Ví đích',
  'A source wallet': 'Ví nguồn',
  'The token contract': 'Contract token',
  'The destination is a token burn address, the assets would be lost forever':
    'Ví đích là địa chỉ đốt token, tài sản sẽ mất vĩnh viễn',
  'The destination is the token contract itself, the assets would be stuck forever':
    'Ví đích đang là chính contract của token, tài sản sẽ bị kẹt vĩnh viễn',
  'Enter a token amount greater than 0': 'Hãy nhập số lượng token lớn hơn 0',
  'Enter a {0} amount greater than 0': 'Hãy nhập số lượng {0} lớn hơn 0',
  'Enter the minimum balance': 'Hãy nhập mức số dư tối thiểu',
  'Automatic {0} funding is on, but the Master Gas Wallet is not set (or its key is not loaded). Set it up in Gas Manager or turn off automatic funding.':
    'Tự động cấp {0} đang bật nhưng chưa có Master Gas Wallet (hoặc khóa Master Gas Wallet chưa nạp). Hãy cấu hình ở trang Gas Manager hoặc tắt tự động cấp.',
  'Automatic {0} sweep is on, but the Master Gas Wallet is not set up in Gas Manager.':
    'Tự động thu hồi {0} đang bật nhưng chưa cấu hình Master Gas Wallet ở trang Gas Manager.',
  'Could not read the balance of the Master Gas Wallet': 'Không đọc được số dư Master Gas Wallet',
  'Could not read the balance from the RPC': 'Không đọc được số dư từ RPC',
  'The source wallet is the same as the destination': 'Ví nguồn trùng với ví đích',
  'No private key in memory': 'Chưa có private key trong bộ nhớ',
  'No {0} in this wallet': 'Không có {0}',
  'The balance is not above the minimum you set': 'Số dư không vượt mức tối thiểu đã đặt',
  'Not enough {0} for the amount you entered': 'Không đủ {0} để chuyển số lượng đã nhập',
  'This wallet delegates to contract {0} through EIP-7702. If you did not set this up yourself, the private key may be leaked and any {1} sent in could be taken right away.':
    'Ví đang ủy quyền EIP-7702 cho contract {0}. Nếu bạn không tự thiết lập, private key có thể đã lộ và {1} cấp vào có thể bị rút ngay.',
  'Not enough {0} for gas, and automatic funding does not apply to this wallet':
    'Không đủ {0} trả gas và tự động cấp {0} không áp dụng cho ví này',
  'The Master Gas Wallet does not have enough {0} to fund gas for this wallet':
    'Master Gas Wallet không đủ {0} để cấp gas cho ví này',
  'The destination is a smart contract. Continue only if you are sure that contract can withdraw this token.':
    'Ví đích là một smart contract. Chỉ tiếp tục nếu bạn chắc chắn contract đó rút được token này.',
  'The destination is a smart contract. Continue only if you are sure that contract can withdraw {0}.':
    'Ví đích là một smart contract. Chỉ tiếp tục nếu bạn chắc chắn contract đó rút được {0}.',
  'The destination is not one of the wallets you manage here. Check the whole address carefully.':
    'Ví đích không nằm trong danh sách ví đang quản lý. Hãy kiểm tra kỹ toàn bộ địa chỉ.',
  'The token name looks like a scam (it contains a link or a reward offer).':
    'Tên token có dấu hiệu lừa đảo (chứa đường link hoặc lời mời nhận thưởng).',
  'Not enough {0} for the amount you entered plus the gas fee':
    'Không đủ {0} để chuyển số lượng đã nhập và trả phí gas',
  'The {0} balance does not cover the gas fee': 'Số dư {0} không đủ trả phí gas',
  'This is the Master Gas Wallet. After this transfer it may have no {0} left to fund gas for other wallets.':
    'Đây là Master Gas Wallet. Chuyển đi thì Master Gas Wallet có thể không còn {0} để cấp gas cho ví khác.',
  'The Master Gas Wallet is not set up in Gas Manager': 'Chưa cấu hình Master Gas Wallet ở trang Gas Manager',
  'This is the Master Gas Wallet': 'Đây là Master Gas Wallet',
  'The {0} balance does not cover the sweep fee': 'Số dư {0} không đủ trả phí thu hồi',
  'All {0} in the selected wallets will be sent to the Master Gas Wallet, including {1} they held before.':
    'Toàn bộ {0} của các ví được chọn sẽ chuyển về Master Gas Wallet, kể cả {1} vốn có từ trước.',
  'Select at least one source wallet': 'Hãy chọn ít nhất một ví nguồn',
  'Wallet {0} is not in your wallet list': 'Ví {0} không nằm trong danh sách quản lý',

  // ---------- Running a batch ----------
  'A batch is running': 'Đang có đợt giao dịch chạy',
  'A batch is running. Locking the wallets will pause it.': 'Đang có đợt giao dịch chạy. Khóa ví sẽ tạm dừng đợt này.',
  'Batch not found': 'Không tìm thấy đợt giao dịch',
  'The last 6 characters of the destination do not match': '6 ký tự cuối của ví đích không khớp',
  'This batch was created for a different network than the one selected':
    'Đợt này được tạo cho mạng khác với mạng đang chọn',
  'This batch has already been run': 'Đợt giao dịch này đã được thực hiện',
  'The preview is more than 15 minutes old. Create it again to get fresh numbers.':
    'Bản xem trước đã quá 15 phút. Hãy tạo lại để có số liệu mới.',
  'No wallet is eligible': 'Không có ví nào đủ điều kiện',
  'This batch cannot be resumed in its current state': 'Đợt giao dịch này không ở trạng thái có thể tiếp tục',
  'No wallets left to process': 'Không còn ví nào cần xử lý',
  'You can retry only after the batch has stopped': 'Chỉ thử lại được khi đợt giao dịch đã dừng',
  'Some transactions have an unknown result. Check the wallets on a block explorer and confirm before sending again.':
    'Có giao dịch không rõ kết quả. Hãy kiểm tra ví trên trang block explorer rồi xác nhận trước khi gửi lại.',
  'No wallets need a retry': 'Không có ví nào cần thử lại',
  'This batch has already finished': 'Đợt giao dịch này đã kết thúc',
  'Another batch is running': 'Đang có đợt giao dịch khác chạy',
  'The Master Gas Wallet has changed since this batch was created. Create a new batch.':
    'Master Gas Wallet đã thay đổi kể từ khi tạo đợt này. Hãy tạo đợt mới.',
  'The private key of the Master Gas Wallet is not loaded': 'Chưa nạp private key của Master Gas Wallet',
  'The Master Gas Wallet is not set': 'Chưa cấu hình Master Gas Wallet',
  'Item {0} not found': 'Không tìm thấy mục {0}',

  // ---------- Result of each wallet ----------
  'The token was transferred. Cancelled before {0} was swept back to the Master Gas Wallet.':
    'Token đã chuyển xong. Đã hủy trước bước thu hồi {0} về Master Gas Wallet.',
  'The token was not transferred. This wallet received {0} from the Master Gas Wallet. Use Sweep {1} if you will not run it again.':
    'Token chưa chuyển. Ví này đã nhận {0} từ Master Gas Wallet, hãy dùng Thu hồi {1} nếu không chạy lại.',
  'Cancelled by you': 'Người dùng đã hủy',
  'Cancelled before broadcast': 'Đã hủy trước khi phát',
  'Transaction result unknown, please check it yourself': 'Không rõ kết quả giao dịch, cần tự kiểm tra',
  'Result of the {0} transfer is unknown, please check it yourself':
    'Không rõ kết quả giao dịch chuyển {0}, cần tự kiểm tra',
  'The transaction now has a result. Click Resume to finish the remaining steps.':
    'Giao dịch đã có kết quả. Bấm Tiếp tục để hoàn tất các bước còn lại.',
  'The earlier transfer failed': 'Giao dịch chuyển trước đó đã thất bại',
  'Paused, can be resumed': 'Tạm dừng, có thể tiếp tục',
  'The funded {0} stays in the wallet for a retry': '{0} đã cấp vẫn nằm trong ví để dùng khi Thử lại',
  'The token transfer batch is missing its token details': 'Đợt chuyển token thiếu thông tin token',
  'The balance is not above the minimum': 'Số dư không vượt mức tối thiểu',
  'Not enough {0} in this wallet': 'Không đủ {0}',
  'Not enough {0} for gas: has {1}, needs {2}': 'Không đủ {0} trả gas: có {1}, cần {2}',
  'The gas price keeps rising. {0} was funded several times and is still not enough':
    'Giá gas tăng liên tục, đã cấp {0} nhiều lần vẫn chưa đủ',
  "The {0} just funded was moved out of the wallet immediately. This wallet's private key may be leaked, stop using it.":
    '{0} vừa cấp đã bị chuyển khỏi ví ngay lập tức. Private key của ví này có thể đã lộ, hãy ngừng sử dụng.',
  'The balance changed after gas funding: {0}': 'Số dư thay đổi sau khi cấp gas: {0}',
  'The token transfer failed': 'Chuyển token không thành công',
  'Not enough {0} for the transfer plus the gas fee': 'Không đủ {0} để chuyển và trả phí gas',
  'The {0} transfer failed': 'Chuyển {0} không thành công',
  'The Master Gas Wallet does not have enough {0}: needs {1}, {2} available after the reserve':
    'Master Gas Wallet không đủ {0}: cần {1}, khả dụng {2} sau khi trừ mức dự trữ',
  '{0} funding failed': 'Cấp {0} không thành công',
  'The {0} sweep failed': 'Thu hồi {0} không thành công',
  'Remaining {0} balance: 0': 'Số dư {0} còn lại: 0',
  '{0} {1} is left and cannot be moved because the sweep fee is {2} {3}':
    'Còn {0} {1} không chuyển được vì phí thu hồi là {2} {3}',

  // ---------- Result of each transaction ----------
  'The signed data of this transaction is no longer available': 'Giao dịch không còn dữ liệu đã ký',
  'The contract did not return a valid balance': 'Contract không trả về số dư hợp lệ',
  'The token returned false in a test transfer': 'Token trả về false khi chuyển thử',
  'The contract refused: {0}': 'Contract từ chối: {0}',
  'The contract refused the transaction: {0}': 'Contract từ chối giao dịch: {0}',
  'The wallet does not have enough {0} for gas': 'Ví không đủ {0} để trả gas',
  'The RPC did not respond to the broadcast, tracking the transaction by hash':
    'RPC không phản hồi khi phát, đang theo dõi theo hash',
  'The nonce has already been used': 'Nonce đã được dùng',
  "The wallet's nonce was used by another transaction": 'Nonce của ví đã bị giao dịch khác sử dụng',
  'The gas price is below what the network accepts. Raise the minimum gas price in Gas Manager.':
    'Giá gas thấp hơn mức mạng chấp nhận. Hãy tăng giá gas tối thiểu trong Cài đặt.',
  'The node rejected the transaction: {0}': 'Node từ chối giao dịch: {0}',
  'The transaction was broadcast but is not confirmed yet. The app keeps tracking it by hash.':
    'Giao dịch đã phát nhưng chưa được xác nhận. Ứng dụng tiếp tục theo dõi theo hash.',
  'The nonce was used by another transaction, and this transaction was not found on the network':
    'Nonce đã bị một giao dịch khác sử dụng, không tìm thấy giao dịch này trên mạng',
  'The transaction ran out of gas. Raise the gas limit buffer and try again.':
    'Giao dịch hết gas giữa chừng. Hãy tăng Gas limit buffer rồi thử lại.',
  'The contract reverted the transaction on-chain': 'Giao dịch bị contract từ chối (revert) on-chain',
  'The transaction succeeded, but the token did not record a transfer to the destination':
    'Giao dịch thành công nhưng token không ghi nhận chuyển tới ví đích',
};

/** Column titles and transaction types in exported CSV and Excel files. */
export const EXPORT_VI: Record<string, string> = {
  'Token balances': 'So du token',
  'No.': 'STT',
  'Label': 'Nhãn',
  'Wallet address': 'Địa chỉ ví',
  'Total USD': 'Tổng USD',
  'Token types': 'Số loại token',
  'Updated at': 'Cập nhật lúc',
  'Wallet': 'Ví',
  'Token name': 'Tên token',
  'Balance': 'Số dư',
  'USD value': 'Giá trị USD',
  'Time': 'Thời gian',
  'Type': 'Loại',
  'From': 'Từ ví',
  'To': 'Đến ví',
  'Amount': 'Số lượng',
  'Gas fee ({0})': 'Phí gas ({0})',
  'Status': 'Trạng thái',
  'Error': 'Lỗi',
  'Fund gas': 'Cấp gas',
  'Transfer token': 'Chuyển token',
  'Sweep {0}': 'Thu hồi {0}',
  'Transfer {0}': 'Chuyển {0}',
};
