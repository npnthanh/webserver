import "server-only";

/**
 * Lịch sử cập nhật (trang About, chỉ Admin xem: server gửi qua /api/ems/changelog, không nằm trong mã trình duyệt).
 * Mỗi lần cập nhật: thêm một mục lên ĐẦU danh sách.
 * Số thứ nhất: thay đổi lớn toàn hệ thống · số thứ hai: thêm tính năng · số thứ ba: sửa lỗi / chỉnh nhỏ.
 * Nhớ đổi lib/version.ts và "version" trong package.json cho khớp.
 * Vẫn không ghi chi tiết lỗ hổng bảo mật, tên khách hàng, địa chỉ máy chủ.
 */
export type ChangeKind = "new" | "improve" | "fix";
export type Release = {
  version: string;
  /** YYYY-MM-DD */
  date: string;
  changes: { kind: ChangeKind; text: string }[];
};

const add = (text: string) => ({ kind: "new" as const, text });
const improve = (text: string) => ({ kind: "improve" as const, text });
const fix = (text: string) => ({ kind: "fix" as const, text });

export const RELEASES: Release[] = [
  {
    version: "3.0.7",
    date: "2026-12-31",
    changes: [
      fix("Bản in và PDF của mẫu báo cáo chuẩn: tên điểm đo, tên đơn vị, tiêu đề có ký tự như \"<\" hoặc \"&\" in ra đúng như đã nhập."),
    ],
  },
  {
    version: "3.0.6",
    date: "2026-12-31",
    changes: [
      fix("Báo cáo tiêu hao: biểu đồ vẽ đủ các ngày trong tháng, xem theo ngày thì đủ 48 nửa giờ; trước đây chỉ vẽ 12 thanh đầu. Nhiều thanh thì xếp thành hai hoặc ba cột, ngày mất số liệu ở giữa kỳ ghi \"—\"."),
      fix("Biểu đồ theo điểm đo trong các báo cáo khác: vẽ đủ mọi điểm đo, không còn dừng ở 12 điểm đầu."),
      fix("Bảng trong khung xem trước báo cáo: con số và đơn vị luôn nằm trên một dòng, tên điểm đo không còn bị bẻ thành nhiều dòng ngắn. Màn hình hẹp thì kéo ngang để xem hết các cột."),
      fix("Bản in và PDF của báo cáo: các thanh của biểu đồ in ra đủ màu mà không cần bật \"Đồ họa nền\"; con số trong bảng không bị gãy dòng; tiêu đề bảng luôn đi cùng bảng."),
      fix("Trang chủ trên máy tính bảng và trang Chi phí trên điện thoại: con số dài không còn bị gãy thành hai dòng."),
      improve("Thiết kế mẫu báo cáo: ô \"Số thanh tối đa\" đổi thành \"Số thanh mỗi cột\", biểu đồ luôn vẽ đủ."),
    ],
  },
  {
    version: "3.0.5",
    date: "2026-12-30",
    changes: [
      fix("Báo cáo, Biểu đồ và Chi phí: khi chọn cả điểm đo tổng lẫn các điểm đo nhánh, số tổng chỉ tính điểm tổng, không cộng trùng và khớp với Trang chủ."),
      fix("Báo cáo so sánh: kỳ liền kề trước, cùng kỳ tháng trước và cùng kỳ năm trước lấy đúng số liệu của kỳ đó. Kỳ đang chạy chỉ so với phần thời gian tương ứng; kỳ đối chiếu chưa có số liệu thì ghi rõ."),
      fix("Báo cáo cảnh báo và Báo cáo tổng hợp: chỉ tính cảnh báo trong kỳ đã chọn, của các điểm đo đang chọn. Cột trạng thái gửi ghi kết quả gửi thật."),
      fix("Báo cáo tiêu hao: biểu đồ cộng đủ các điểm đo đang chọn, trước đây chỉ vẽ điểm đo đầu tiên."),
      fix("Báo cáo với khoảng thời gian tùy chọn có chọn giờ: chỉ tính đúng các giờ đã chọn, khớp với trang Chi phí."),
      fix("Nhật ký cảnh báo: mỗi lần vượt ngưỡng chỉ còn một dòng, ghi lúc bắt đầu và giá trị vượt xa ngưỡng nhất; danh sách xếp theo giờ, mới nhất ở trên."),
      fix("Lưu danh sách điểm đo: các cảnh báo đã ghi vẫn gắn với điểm đo của nó, lọc theo điểm đo không còn thiếu cảnh báo cũ."),
      fix("Thông báo mất kết nối và kết nối trở lại chỉ gửi một lần cho mỗi lần mất kết nối."),
      fix("Cấu hình điểm đo: cột Giá trị hiện tại hiện chỉ số mới nhất của đồng hồ."),
      fix("Nút sao chép tài khoản khách hàng: khi khách đã đổi mật khẩu thì không ghi mật khẩu cũ nữa."),
      fix("Dự án tạm dừng: dòng nhắc trên trang khách hàng ghi đúng là hệ thống không ghi số liệu mới."),
      improve("Dự án chưa cài ngưỡng cảnh báo: bỏ hai ngưỡng có sẵn trên chỉ số điện năng cộng dồn vì sớm muộn cũng báo vượt liên tục. Vẫn tự thêm được khi cần."),
      improve("Biểu đồ điện năng: trục số tự co theo số liệu, cột không còn bị lùn khi số liệu nhỏ."),
      improve("Máy chủ cài mới chỉ nhận số liệu từ gateway của mình; muốn đồng bộ từ máy chủ khác thì phải khai báo."),
    ],
  },
  {
    version: "3.0.4",
    date: "2026-12-29",
    changes: [
      improve("Biểu đồ, Chi phí, Cảnh báo và các trang có biểu đồ khác: màu cam, vàng và đỏ chuyển sang tông trầm, nhìn lâu không chói mắt."),
      improve("Khi cấu hình dự án: thêm nút \"← Dự án\" ở góc trên để quay về danh sách dự án; tên mục cha ở thanh vị trí phía trên bấm vào được."),
      improve("Con trỏ chuột thống nhất ở mọi trang: nút bấm được hiện hình bàn tay, nút đang khoá hoặc đang xử lý hiện dấu cấm."),
      fix("Cấu hình khí nhà kính: xoá nguồn phát thải có hộp hỏi lại trước khi xoá, tránh mất số liệu đã nhập vì bấm nhầm."),
    ],
  },
  {
    version: "3.0.3",
    date: "2026-12-28",
    changes: [
      improve("Các ô số liệu tổng quan màu vàng cam và đỏ: nền dịu hơn, bớt chuyển màu, nhìn lâu không chói mắt. Con số vẫn to và đậm như trước."),
    ],
  },
  {
    version: "3.0.2",
    date: "2026-12-27",
    changes: [
      fix("Tài nguyên máy chủ: mức tăng mỗi ngày và ngày dự kiến đầy ổ đĩa tính theo ngày bình thường, không còn bị thổi phồng bởi những ngày cập nhật website hoặc dọn ổ đĩa."),
    ],
  },
  {
    version: "3.0.1",
    date: "2026-12-25",
    changes: [
      improve("Các ô số liệu tổng quan ở mọi trang: màu nền rõ hơn, con số to và đậm hơn, dễ nhìn từ xa."),
    ],
  },
  {
    version: "3.0.0",
    date: "2026-12-24",
    changes: [
      improve("Giao diện mới cho toàn bộ hệ thống: trang quản trị, trang theo dõi của khách, trang đăng nhập và các cửa sổ thêm / sửa. Dữ liệu và cách dùng giữ nguyên."),
      improve("Menu trái của trang quản trị luôn cố định và tự co giãn theo màn hình; trang theo dõi của khách chuyển sang menu ngang phía trên."),
      improve("Hiển thị gọn hơn trên điện thoại, máy tính bảng và ở nền tối."),
      fix("Cảnh báo vượt ngưỡng: thời gian hiện đúng ngày giờ, không còn hiện thành một dãy số."),
    ],
  },
  {
    version: "2.20.0",
    date: "2026-12-24",
    changes: [
      add("Danh sách Gateway: hiển thị cường độ tín hiệu (dBm) của từng gateway, ngay dưới nhiệt độ / độ ẩm tủ. Gateway chưa gửi thông số này thì hiện dấu —."),
    ],
  },
  {
    version: "2.19.3",
    date: "2026-12-24",
    changes: [
      improve("Trang Danh sách Gateway mở và tự làm mới nhanh hơn: chỉ tải đúng phần đang hiển thị, không còn chậm dần khi số bản tin tăng."),
    ],
  },
  {
    version: "2.19.2",
    date: "2026-12-23",
    changes: [
      fix("Gateway: bản tin có loại kết nối chưa xác định (IT = 0) được nhận và lưu số liệu bình thường, không còn báo lỗi định dạng."),
    ],
  },
  {
    version: "2.19.1",
    date: "2026-12-23",
    changes: [
      fix("Cấu hình dự án: có lại ô \"Ngôn ngữ hệ thống\". Hiện ô này mới lưu lựa chọn, giao diện tiếng Anh sẽ có ở bản cập nhật sau."),
    ],
  },
  {
    version: "2.19.0",
    date: "2026-12-23",
    changes: [
      add("Cấu hình dự án: đặt được \"Thời gian chờ cảnh báo\" (0 đến 60 phút). Thông số phải vượt ngưỡng liên tục đủ thời gian này mới cảnh báo; để 0 thì báo ngay như trước."),
      fix("Cấu hình dự án: chọn màu giao diện Sáng / Tối / Hệ thống là đổi ngay, khớp với nút sáng/tối trên đầu trang."),
      fix("Cấu hình dự án: bỏ các ô không còn dùng (Phân loại, Thời gian bắt đầu, Số lượng cảnh báo, Gmail, Mật khẩu, Ngôn ngữ) và đánh lại số thứ tự."),
    ],
  },
  {
    version: "2.18.4",
    date: "2026-12-23",
    changes: [
      fix("Báo cáo phát thải và báo cáo tổng hợp: nguồn nhập số liệu lấy theo đúng kỳ báo cáo (tháng, năm); kỳ không trọn tháng thì chia đều theo số ngày và có ghi chú."),
      fix("Đăng nhập: nhiều người đăng nhập cùng một lúc không còn bị báo \"Không thể đăng nhập lúc này\"."),
    ],
  },
  {
    version: "2.18.3",
    date: "2026-12-23",
    changes: [
      fix("Khí nhà kính, Trang chủ dự án và báo cáo kiểm kê Word: phát thải từ điện tính cả phần điện năng dùng trong lúc mất kết nối qua đêm, khớp với trang Biểu đồ và Chi phí."),
      fix("Báo cáo phát thải: nguồn lấy từ đồng hồ đo hiện đúng số tấn và điện năng của chính đồng hồ đó, không còn ra 0; tổng phát thải ở báo cáo tổng hợp cũng tính đủ các nguồn này."),
      fix("Khí nhà kính: biểu đồ cột theo thời gian hiện được nguồn lấy từ đồng hồ đo."),
    ],
  },
  {
    version: "2.18.2",
    date: "2026-12-23",
    changes: [
      fix("Biểu đồ, Chi phí, Báo cáo và Trang chủ dự án: phần điện năng \"Không xác định\" khung giờ khi mất kết nối qua đêm giờ hiện ở đúng ngày có số liệu trở lại; cộng các ngày bằng đúng số của tháng."),
      fix("Thay đồng hồ trong lúc mất kết nối: phần điện năng chưa rõ giờ sử dụng được tính vào \"Không xác định\", không còn dồn vào khung giờ cuối của đồng hồ cũ."),
      improve("Báo cáo: chỉ số đầu kỳ nối tiếp từ chỉ số cuối kỳ trước, để cuối kỳ trừ đầu kỳ khớp với sản lượng."),
    ],
  },
  {
    version: "2.18.1",
    date: "2026-12-22",
    changes: [
      improve("Danh sách dự án: bỏ nút bánh răng, nút bút chì giờ mở thẳng khu cấu hình dự án (thông tin, trang chủ, điểm đo, khí nhà kính, cảnh báo, chi phí, báo cáo)."),
    ],
  },
  {
    version: "2.18.0",
    date: "2026-12-22",
    changes: [
      add("Cấu hình website → Tài nguyên máy chủ (chỉ Admin): xem ổ đĩa, RAM, tải CPU và dung lượng database đang dùng, còn trống bao nhiêu."),
      add("Tài nguyên máy chủ: theo dõi dữ liệu tăng mỗi ngày, biểu đồ dung lượng 30 ngày và dự báo còn bao nhiêu ngày thì đầy ổ đĩa, để biết khi nào cần nâng cấp máy chủ."),
    ],
  },
  {
    version: "2.17.0",
    date: "2026-12-22",
    changes: [
      add("Danh sách dự án: nút bánh răng mở thẳng khu cấu hình dự án (trang chủ, điểm đo, khí nhà kính, cảnh báo, chi phí, báo cáo)."),
      improve("Biểu đồ chỉ tải những điểm đo và thông số đang xem, mở trang và đổi tab nhanh hơn nhiều khi dự án có nhiều đồng hồ."),
      improve("Số liệu đo được nén và sắp xếp theo ngày, tốn ít dung lượng hơn khoảng 3 lần; số liệu cũ hơn thời hạn lưu chi tiết vẫn xem được theo từng 15 phút."),
      improve("Nhận số liệu từ gateway ổn định hơn khi nhiều đồng hồ gửi cùng lúc; các việc tính toán chạy nền được chia nhỏ để không làm chậm trang."),
      improve("Lưu, thêm đồng hồ trong Danh sách đồng hồ nhanh hơn nhiều."),
    ],
  },
  {
    version: "2.16.4",
    date: "2026-12-18",
    changes: [
      improve("Máy chủ web có thể chỉ nhận kết nối nội bộ khi chạy sau máy chủ chuyển tiếp, an toàn hơn khi cài trên máy chủ riêng."),
    ],
  },
  {
    version: "2.16.3",
    date: "2026-12-18",
    changes: [
      improve("Cấu hình cảnh báo của dự án trên điện thoại: mỗi ngưỡng không còn bị chữ dồn, ô nhập và nút Điểm đo áp dụng hiển thị gọn."),
      improve("Chi phí: bảng tiền điện theo khung giờ bỏ dòng ghi chú thừa, cột số không còn bị xuống dòng."),
      improve("Danh sách đồng hồ trên điện thoại: bộ lọc gọn trong 2 hàng."),
      improve("Hệ số phát thải: cột tên nguồn rộng hơn, các cột số vừa đủ."),
    ],
  },
  {
    version: "2.16.2",
    date: "2026-12-18",
    changes: [
      improve("Cấu hình dự án → Quản lý tài khoản: bỏ khung Kỹ thuật phụ trách và dòng tiêu đề thừa, nút Thêm mới tài khoản nằm cùng hàng tiêu đề."),
      improve("Nhật ký cảnh báo: bỏ cột Nội dung cảnh báo (trùng với các cột khác, rê chuột vào dòng để xem), chia lại độ rộng cột cho bảng gọn hơn."),
    ],
  },
  {
    version: "2.16.1",
    date: "2026-12-17",
    changes: [
      improve("Cấu hình dự án (Quản lý tài khoản, Cảnh báo): nút sửa và xoá cùng kiểu với các trang khác."),
    ],
  },
  {
    version: "2.16.0",
    date: "2026-12-17",
    changes: [
      add("Khí nhà kính: nút Xuất báo cáo Word điền số liệu của năm đang xem và năm trước (bảng tóm tắt nguồn phát thải, bảng nguồn theo phạm vi, tổng phát thải, tên và địa chỉ công ty) vào mẫu báo cáo kiểm kê."),
      add("Thư viện báo cáo: tải lên, thay, tải về và xoá mẫu Word báo cáo kiểm kê khí nhà kính."),
      improve("Quản lý tài khoản khách hàng: hỏi xác nhận trước khi xoá tài khoản."),
      improve("Quản lý tài khoản khách hàng: chỉ sửa được tài khoản của mình (không tự đổi quyền, không tự xoá) và sửa, xoá tài khoản cấp dưới; không sửa, xoá tài khoản cùng cấp."),
    ],
  },
  {
    version: "2.15.2",
    date: "2026-12-17",
    changes: [
      fix("Cấu hình → Quản lý tài khoản (trang khách hàng): tài khoản Admin và Xem và chỉnh sửa của khách tạo và xoá được tài khoản nhánh cùng cấp hoặc thấp hơn (trước đây báo không có quyền)."),
    ],
  },
  {
    version: "2.15.1",
    date: "2026-12-16",
    changes: [
      improve("Bảng ngưỡng cảnh báo (Thư viện cảnh báo và Cấu hình cảnh báo của dự án) sửa hoàn toàn trực tiếp: nút Thêm dòng lại thêm một dòng ngay trong bảng thay vì mở hộp thoại."),
    ],
  },
  {
    version: "2.15.0",
    date: "2026-12-16",
    changes: [
      add("Danh sách dự án: bấm Chờ duyệt xoá (hoặc nút xoá) để mở hộp thoại duyệt: Admin khác chọn Duyệt xoá hoặc Từ chối, người gửi yêu cầu có thể huỷ yêu cầu."),
      improve("Hệ số phát thải: bảng gọn mỗi nguồn một dòng, các khí CO₂ / CH₄ / N₂O nằm cạnh nhau, xem hết trên một màn hình; ô tìm kiếm chuyển lên cạnh tab và tiêu đề trang không đổi khi chuyển tab."),
      improve("Thêm dòng cảnh báo (Thư viện cảnh báo và Cấu hình cảnh báo của dự án) mở trong hộp thoại chọn tham số, tên và ngưỡng."),
      improve("Hộp thoại thêm / sửa không còn đóng khi bấm ra ngoài; bấm Esc khi đang nhập sẽ hỏi lại trước khi bỏ thay đổi."),
      improve("Trang About, Cấu hình website và Thông tin dự án dùng cùng độ rộng với các trang quản trị khác."),
      fix("Thư viện cảnh báo: khung không còn bị đẩy xuống khi lưu hoặc chuyển mẫu; thông báo hiện ở góc màn hình."),
      fix("Thông tin dự án: email dài xuống dòng tại dấu @ thay vì cắt giữa chữ."),
    ],
  },
  {
    version: "2.14.0",
    date: "2026-12-16",
    changes: [
      add("Loại đồng hồ có biểu tượng và màu riêng: quản trị viên chọn trong hộp thoại Thêm / Sửa loại điểm đo (9 biểu tượng, 10 màu, có xem trước). Danh sách đồng hồ tô biểu tượng và cột Phân loại theo màu của loại; loại mới tự gợi ý biểu tượng và màu theo tên thay vì luôn hiện tia sét."),
      fix("Danh sách đồng hồ: biểu tượng hiển thị đúng theo loại hiện tại của thiết bị (trước đây thiết bị đổi loại vẫn giữ biểu tượng cũ)."),
      fix("Danh sách dự án: nút sao chép link cho khách hàng thẳng hàng ở mọi dòng; tên và email kỹ thuật dài được rút gọn, rê chuột để xem đầy đủ."),
      improve("Danh sách đồng hồ: tổng số đồng hồ hiện cạnh tiêu đề thay cho thẻ thống kê đứng riêng."),
      improve("Đổi tên Máy chủ Gateway thành Danh sách Gateway (menu, tiêu đề trang, phân quyền); bỏ dòng tiêu đề thừa trong trang."),
      improve("Mã cảnh báo gateway: cột và ô chọn Ý nghĩa chỉ còn Bắt đầu cảnh báo / Kết thúc cảnh báo."),
    ],
  },
  {
    version: "2.13.0",
    date: "2026-12-16",
    changes: [
      improve("Sơ đồ đơn tuyến đổi sang kiểu bản vẽ kỹ thuật nền tối: lưới kẻ ô, nguồn lưới, máy biến áp và thanh cái theo ký hiệu đơn tuyến, mỗi nhánh có ký hiệu máy cắt và biến dòng, thẻ điểm đo gọn hơn."),
      add("Bấm Làm mới (trên sơ đồ, biểu đồ, chi phí) giờ có hiệu ứng đang tải và thông báo đã làm mới kèm giờ cập nhật."),
      improve("Trang Biểu đồ và Chi phí dùng chung một kiểu danh sách điểm đo: cụm Chọn tất cả / Bỏ chọn, nút Lưu lựa chọn ở chân danh sách, danh sách không còn bị ép nhỏ trên màn hình thấp."),
      improve("Gọn giao diện khách hàng: bỏ các dòng mô tả thừa ở Khí nhà kính, Cảnh báo, Báo cáo và các mục Cấu hình; lịch sử thay đồng hồ thu gọn, bấm để xem."),
      improve("Bảng model đồng hồ, mã cảnh báo, khung giờ giá điện không còn thanh trượt ngang trên màn hình nhỏ; danh sách thả xuống tự mở lên trên khi gần đáy màn hình; thống nhất một kiểu mũi tên và nút xóa."),
      improve("Hộp thoại tài khoản: chọn dự án có ô tìm kiếm và danh sách cuộn gọn khi có nhiều dự án."),
      improve("Trạng thái dự án: Bảo trì vẫn ghi số liệu nhưng không sinh cảnh báo và không gửi thông báo; Tạm dừng không ghi số liệu mới và không cảnh báo."),
    ],
  },
  {
    version: "2.12.0",
    date: "2026-12-15",
    changes: [
      improve("Thêm mới và chỉnh sửa ở mọi trang quản trị (dự án, thiết bị, điểm đo, tài khoản, hệ số phát thải, nguồn khí nhà kính, model đồng hồ, mã cảnh báo, thư viện mẫu, vai trò...) giờ mở trong hộp thoại ngay trên trang, không chuyển sang trang mới hay hiện khung nhập trên đầu nữa."),
      add("Trong hộp thoại thêm điểm đo có thể thêm đồng hồ mới ngay tại chỗ; trong hộp thoại dự án có thể thêm tài khoản quản lý ngay tại chỗ."),
      fix("Nút xóa ở trang hệ số phát thải đã hoạt động (có hỏi xác nhận trước khi xóa)."),
    ],
  },
  {
    version: "2.11.11",
    date: "2026-12-15",
    changes: [
      improve("Cảnh báo: cả trang cuộn chung. Phần tiêu đề, thống kê và bộ lọc không còn đứng cố định chiếm nửa màn hình, kéo xuống là bảng cảnh báo hiện được nhiều dòng."),
    ],
  },
  {
    version: "2.11.10",
    date: "2026-12-15",
    changes: [
      improve("Cảnh báo: bảng nhật ký cảnh báo chia lại độ rộng cột theo lượng chữ. Cột ngắn (thời điểm, trạng thái, giá trị) vừa đủ, cột Nội dung cảnh báo rộng ra nên không còn bị dồn thành cột chữ hẹp và dài."),
    ],
  },
  {
    version: "2.11.9",
    date: "2026-12-14",
    changes: [
      fix("Khí nhà kính: trang tổng hợp của dự án chỉ có 1 nguồn (hoặc mọi phát thải dồn vào 1 phạm vi) cũng ẩn biểu đồ tròn, biểu đồ tỷ trọng và cột Tỷ trọng vì luôn là 100%."),
    ],
  },
  {
    version: "2.11.8",
    date: "2026-12-14",
    changes: [
      improve("Khí nhà kính: khi xem chi tiết một nguồn phát thải thì ẩn biểu đồ tròn (một nguồn luôn là 100%), bảng chi tiết kéo rộng hết khung."),
    ],
  },
  {
    version: "2.11.7",
    date: "2026-12-14",
    changes: [
      fix("Làm tròn số theo đúng cách Excel: chữ số bỏ đi từ 5 trở lên thì làm tròn lên (VD 2,505 → 2,51; 2,50111854 → 2,501119). Trước đây một số giá trị bị làm tròn xuống do sai số tính toán."),
      fix("Khí nhà kính: không làm tròn ở từng bước trung gian (từng tháng, từng nguồn) nữa, chỉ làm tròn một lần khi hiển thị nên tổng khớp với tính bằng Excel."),
    ],
  },
  {
    version: "2.11.6",
    date: "2026-12-14",
    changes: [
      fix("File Excel tải về (file mẫu nhập số liệu, xuất bảng, báo cáo): dòng cao hơn, chữ tiếng Việt có dấu không còn bị cắt nửa khi mở bằng Excel."),
    ],
  },
  {
    version: "2.11.5",
    date: "2026-12-14",
    changes: [
      fix("Nguồn phát thải: hệ số phát thải được sao chép vào nguồn lúc chọn áp dụng. Sau đó sửa tên, sửa giá trị hoặc xóa hệ số trong thư viện không còn làm thay đổi nguồn đã áp dụng (cả số liệu tính tấn CO₂e). Muốn dùng giá trị mới thì chọn lại hệ số cho nguồn. Nguồn đã có từ trước được giữ cố định theo giá trị thư viện tại thời điểm cập nhật này."),
    ],
  },
  {
    version: "2.11.4",
    date: "2026-12-14",
    changes: [
      improve("Khí nhà kính: bảng Chi tiết phát thải luôn thấy đủ Số liệu và Giá trị (tấn) mà không phải cuộn ngang; phạm vi hiển thị ngay dưới tên hạng mục."),
      improve("Khí nhà kính: khi xem một nguồn, số liệu hiện thẳng trong bảng; nút \"+ Nhập số liệu\" chuyển lên góc trên bên phải."),
      improve("Khí nhà kính: xem một nguồn thì ẩn cột và biểu đồ tỷ trọng (chỉ có ý nghĩa khi so từ 2 nguồn trở lên)."),
    ],
  },
  {
    version: "2.11.3",
    date: "2026-12-14",
    changes: [
      fix("Khí nhà kính: số liệu đã nhập giờ hiện ngay ở bảng Chi tiết phát thải (số liệu kèm đơn vị và giá trị tấn CO₂e). Trang mặc định xem theo Năm để thấy đủ các tháng đã nhập."),
      improve("Khí nhà kính: bảng tổng quan chỉ để xem; nhập số liệu khi chọn phạm vi hoặc nguồn phát thải ở cột trái."),
      improve("Khí nhà kính: số tấn CO₂e hiển thị thống nhất 2 chữ số sau dấu phẩy; ô nhập số liệu hiện đủ đơn vị (VD giờ/người/năm); cột \"Phát thải\" ghi đơn vị tấn CO₂e ở dòng dưới."),
    ],
  },
  {
    version: "2.11.2",
    date: "2026-12-14",
    changes: [
      improve("Biểu đồ mất cân bằng pha: mỗi nhóm chỉ còn một đường thể hiện mức mất cân bằng chung của 3 pha (lấy pha lệch nhiều nhất), thay cho 3 đường từng pha. Áp dụng cho dòng điện (I_unb), điện áp pha (U_unb_Pha) và điện áp dây (U_unb_Day)."),
    ],
  },
  {
    version: "2.11.1",
    date: "2026-12-14",
    changes: [
      improve("Biểu đồ: nhãn gọn hơn, bỏ phần mã thông số trong ngoặc ở ô tích chọn và chú thích đường (VD \"P_Ph1\" thay cho \"P_Ph1 (Papa)\"). Ô tích công suất ghi \"P (kW)\", \"Q (kVAr)\", \"S (kVA)\"; hệ số công suất ghi \"PF\", \"DPF\"; THD ghi \"THDu_Pha\", \"THDu_Day\", \"THDi\"."),
      improve("Biểu đồ công suất, hệ số công suất, THD và sóng hài theo bậc: mỗi lần chỉ xem một nhóm, tích nhóm này sẽ tự bỏ tích nhóm kia (không vẽ chung các đại lượng khác nhau trên một đồ thị)."),
    ],
  },
  {
    version: "2.11.0",
    date: "2026-12-14",
    changes: [
      add("Biểu đồ: chỉnh được trục tung từng biểu đồ (Tự động hoặc Cố định từ – đến), lưu lại bằng nút \"Lưu lựa chọn\". Biểu đồ tần số mặc định trục tung 0–60 Hz."),
      fix("Biểu đồ công suất, hệ số công suất, tần số: chiều cao tự co theo màn hình để luôn thấy đủ trục tung và trục hoành, kể cả laptop màn hình thấp hoặc đặt tỉ lệ hiển thị lớn."),
    ],
  },
  {
    version: "2.10.1",
    date: "2026-12-14",
    changes: [
      fix("Thanh menu trên cùng của trang dự án không còn bị tràn và hiện thanh cuộn ngang trên màn hình nhỏ hoặc khi phóng to (laptop 1366px, màn hình đặt tỉ lệ 125–175%). Dưới 1280px các mục chỉ hiện biểu tượng, riêng mục đang xem có chữ; rê chuột vào biểu tượng để xem tên."),
    ],
  },
  {
    version: "2.10.0",
    date: "2026-12-13",
    changes: [
      improve("Sơ đồ đơn tuyến: giao diện mới dễ nhìn hơn. Giao diện sáng nền xám xanh nhạt, giao diện tối nền xanh dương; tên sơ đồ dạng tab ở mép trên, hoạ tiết mạch điện ở góc, thêm chú thích màu dây."),
      improve("Sơ đồ đơn tuyến: thanh cái và nguồn lưới có vạch vàng chạy, nhánh vào điểm đo đang đo có vạch xanh chạy, nhánh chưa gắn / mất kết nối là nét đứt xám."),
      improve("Sơ đồ đơn tuyến: thẻ điểm đo chữ to hơn; điểm đo chưa gắn đồng hồ hiện gọn một dòng."),
      add("Sơ đồ đơn tuyến: sửa được nhãn thanh cái; nhãn lưới điện và nhãn thanh cái được xuống dòng (dòng đầu là tiêu đề, các dòng sau là ghi chú)."),
    ],
  },
  {
    version: "2.9.0",
    date: "2026-12-13",
    changes: [
      add("Biểu đồ: nút \"Lưu lựa chọn\" cạnh \"Bảng chi tiết\" lưu nhóm thông số đã tích (VD Công suất P / Q / S) và các đường đã tắt trên chú thích, lần sau mở biểu đồ không phải tích lại."),
      add("Biểu đồ và Chi phí: nút \"Lưu lựa chọn\" ở danh sách điểm đo, lần sau mở trang giữ đúng các điểm đo đã chọn."),
    ],
  },
  {
    version: "2.8.7",
    date: "2026-12-13",
    changes: [
      improve("Quản lý tài khoản của dự án: tài khoản \"Xem và chỉnh sửa\" được tạo và quản lý tài khoản cùng cấp hoặc thấp hơn (không tạo được tài khoản Admin), và không nhìn thấy tài khoản cấp cao hơn mình."),
    ],
  },
  {
    version: "2.8.6",
    date: "2026-12-13",
    changes: [
      improve("Trang chủ dự án: dự án tính tiền điện theo bậc thang thì biểu đồ tròn ghi \"Tiền điện theo bậc lũy tiến\" thay cho \"theo khung giờ\" (tiêu đề tự đặt vẫn giữ nguyên)."),
    ],
  },
  {
    version: "2.8.5",
    date: "2026-12-13",
    changes: [
      fix("Trang chủ dự án: sóng điện ở khung tên dự án không còn bị đứt giữa chừng trên màn hình rộng."),
    ],
  },
  {
    version: "2.8.4",
    date: "2026-12-13",
    changes: [
      improve("Báo cáo: mỗi khung giờ / nhóm / bậc là một ô tích riêng (VD Bậc 1, Bậc 2… hoặc Giờ bình thường, Thấp điểm, Cao điểm), chọn cột nào thì báo cáo hiện cột đó."),
      add("Báo cáo: nút \"Lưu lựa chọn\" ở phần chọn trường dữ liệu, lần sau mở báo cáo không phải tích lại."),
      fix("Báo cáo theo biểu giá bậc thang không còn hiện cột giờ bình thường / thấp điểm / cao điểm toàn số 0 khi biểu giá đổi giữa kỳ."),
    ],
  },
  {
    version: "2.8.3",
    date: "2026-12-13",
    changes: [
      fix("Báo cáo tổng hợp: trường \"Tiêu thụ theo khung giờ\" hiện đủ giờ bình thường, thấp điểm và cao điểm (trước chỉ có cao điểm); biểu giá bậc thang / nhóm tự đặt thì hiện theo từng bậc / nhóm."),
    ],
  },
  {
    version: "2.8.2",
    date: "2026-12-13",
    changes: [
      fix("Báo cáo tiêu hao và báo cáo chi phí (biểu giá bậc thang / nhóm tự đặt): ô tóm tắt đầu báo cáo hiện đủ mọi bậc theo thứ tự, không chỉ 3 bậc lớn nhất."),
    ],
  },
  {
    version: "2.8.1",
    date: "2026-12-12",
    changes: [
      improve("Trang Khí nhà kính dùng rộng màn hình như trang chủ, bớt khoảng trắng hai bên trên màn hình lớn."),
    ],
  },
  {
    version: "2.8.0",
    date: "2026-12-12",
    changes: [
      improve("Sơ đồ đơn tuyến làm mới giao diện: nền xanh lưới điện, dây có điện sáng vàng với xung sáng chạy từ lưới xuống từng điểm đo (dây mất kết nối màu xám, đứng yên), thanh cái và cột điện phát sáng nhẹ."),
      improve("Thẻ điểm đo trên sơ đồ dễ đọc hơn: viền và chấm trạng thái theo màu (bình thường / cảnh báo / ngoại tuyến), thông số chia hai cột tên – giá trị thẳng hàng; nút điều khiển sơ đồ cùng tông nền tối. Thông tin hiển thị giữ nguyên."),
    ],
  },
  {
    version: "2.7.5",
    date: "2026-12-12",
    changes: [
      improve("Trang chủ dự án: khung tên dự án làm lại với hình sóng điện 3 pha tự vẽ khi mở trang và một xung sáng chạy dọc như dòng điện; bỏ các hiệu ứng rời rạc trước đó."),
    ],
  },
  {
    version: "2.7.4",
    date: "2026-12-12",
    changes: [
      improve("Trang chủ dự án: khung tên dự án đổi sang nền xanh đậm chuyển sắc, có đường cong và ánh sáng chuyển động nhẹ, nhìn tươi và có sức sống hơn (nội dung giữ nguyên)."),
    ],
  },
  {
    version: "2.7.3",
    date: "2026-12-12",
    changes: [
      fix("Chi phí → Chi tiết chi phí: thanh thu phóng chuyển về dưới biểu đồ (và dưới bảng số liệu), giống biểu đồ điện năng."),
    ],
  },
  {
    version: "2.7.2",
    date: "2026-12-12",
    changes: [
      fix("Biểu đồ điện năng: Tổng điện năng tiêu thụ (và các cột theo khung giờ / bậc) cập nhật ngay theo bản tin mới nhất, không còn trễ khoảng 1 phút so với số mẫu đang xem."),
    ],
  },
  {
    version: "2.7.1",
    date: "2026-12-11",
    changes: [
      improve("Gateway → Vùng bản tin lỗi: nhập giới hạn dung lượng quá 5120 MB (5 GB) thì hiện cảnh báo đỏ và không cho nhập số lớn hơn; dưới 100 MB thì báo và không cho lưu."),
    ],
  },
  {
    version: "2.7.0",
    date: "2026-12-11",
    changes: [
      add("Cấu hình website → Xoá dữ liệu (chỉ Admin): xoá số liệu đo của một dự án theo khoảng ngày (tuỳ chọn xoá cả lịch sử cảnh báo), có ước tính số dữ liệu sẽ xoá. Cần một Admin khác xác nhận (gõ lại mã dự án) thì hệ thống mới xoá; xoá chạy nền theo lô, xem được tiến độ."),
      add("Chuông thông báo báo các yêu cầu xoá dữ liệu: gửi, xác nhận, từ chối, huỷ, xoá xong."),
    ],
  },
  {
    version: "2.6.0",
    date: "2026-12-11",
    changes: [
      add("Gateway: lọc thêm bản tin gửi lặp — bản tin có cả CRC và MAC trùng một bản tin đã nhận trước đó (kể cả dữ liệu cũ) không được lưu số liệu, ghi vào Vùng bản tin lỗi với lý do \"CRC và MAC trùng\"."),
    ],
  },
  {
    version: "2.5.5",
    date: "2026-12-11",
    changes: [
      improve("Máy chủ Gateway → Vùng bản tin lỗi: giới hạn dung lượng tối đa nâng lên 5 GB (5120 MB); ô nhập chỉ nhận số và không cho nhập vượt 5 GB."),
    ],
  },
  {
    version: "2.5.4",
    date: "2026-12-11",
    changes: [
      fix("Điện năng tiêu thụ không còn bị hụt ở khung 15 phút có thay đồng hồ / reset chỉ số giữa khung: phần đồng hồ cũ chạy trong khung trước lúc thay nay được cộng đủ."),
    ],
  },
  {
    version: "2.5.3",
    date: "2026-12-10",
    changes: [
      fix("Biểu đồ → Bảng dữ liệu: khi xem chồng nhiều điểm đo, mỗi điểm đo có cột PN và RE riêng (trước đây bị ẩn)."),
      fix("File Excel xuất từ biểu đồ không còn lặp đơn vị trong tiêu đề cột (vd. \"(kWh) (kWh)\")."),
    ],
  },
  {
    version: "2.5.2",
    date: "2026-12-10",
    changes: [
      add("Biểu đồ → Bảng dữ liệu và file Excel có thêm cột PN (packet number) — số thứ tự bản tin do gateway đánh, đặt cạnh cột RE."),
    ],
  },
  {
    version: "2.5.1",
    date: "2026-12-10",
    changes: [
      improve(
        "Chuyển phần phân quyền vai trò từ Cấu hình website sang trang Quản trị người dùng (tab \"Phân quyền\", chỉ Admin); đường dẫn cũ tự chuyển sang trang mới.",
      ),
    ],
  },
  {
    version: "2.5.0",
    date: "2026-12-10",
    changes: [
      add(
        "Biểu đồ → Bảng dữ liệu và file Excel xuất ra có thêm cột RE (replay): 1 = bản tin gửi bù sau khi mất mạng, 0 = bản tin thời gian thực, giúp theo dõi gateway.",
      ),
    ],
  },
  {
    version: "2.4.10",
    date: "2026-12-10",
    changes: [
      improve(
        "Sửa dự án → Cấu hình cảnh báo: bỏ phần tiêu đề, mô tả và khối \"Giá trị tức thời Gateway bắn về\"; trang chỉ còn ô chọn mẫu cảnh báo và danh sách ngưỡng.",
      ),
    ],
  },
  {
    version: "2.4.9",
    date: "2026-12-10",
    changes: [
      fix(
        "Cấu hình → Cụm điểm đo: căn lại bảng điểm đo — các cột thẳng hàng, tên và mã dài được cắt gọn (rê chuột để xem đủ) thay vì tràn sang cột bên cạnh.",
      ),
    ],
  },
  {
    version: "2.4.8",
    date: "2026-12-10",
    changes: [
      improve(
        "Đồng bộ phông chữ con số theo trang chủ ở các trang Biểu đồ, Chi phí, Cảnh báo, Báo cáo, Cấu hình và file PDF xuất ra; chỉ mã điểm đo, số serial và ký hiệu công thức giữ phông đơn cách.",
      ),
    ],
  },
  {
    version: "2.4.7",
    date: "2026-12-10",
    changes: [improve("Khí nhà kính: các con số dùng cùng phông chữ với toàn trang thay cho phông chữ đơn cách, dễ đọc và đồng bộ hơn.")],
  },
  {
    version: "2.4.6",
    date: "2026-12-10",
    changes: [
      fix("Khí nhà kính: số tổng ở giữa biểu đồ tròn không còn tràn ra ngoài vòng (rút gọn số lẻ, rê chuột để xem số đầy đủ)."),
      fix("Khí nhà kính: tiêu đề cột Giá trị và Tỷ trọng không còn dính nhau; ô tổng toàn nhà máy không bị xuống dòng."),
    ],
  },
  {
    version: "2.4.5",
    date: "2026-12-10",
    changes: [improve("Báo cáo: gộp hai nút Xuất Excel và Xuất PDF thành một nút \"Xuất báo cáo\" có menu chọn định dạng.")],
  },
  {
    version: "2.4.4",
    date: "2026-12-10",
    changes: [improve("Trang chủ dự án trải rộng theo màn hình, bớt khoảng trắng hai bên trên màn hình lớn.")],
  },
  {
    version: "2.4.3",
    date: "2026-12-10",
    changes: [
      fix("Khí nhà kính: bảng Chi tiết phát thải giữ cùng độ rộng cột ở mọi phạm vi, tiêu đề cột không còn bị xuống dòng."),
      fix("Quản lý tài khoản khách hàng: nút \"Thêm mới tài khoản\" bỏ dấu + thừa cạnh biểu tượng."),
    ],
  },
  {
    version: "2.4.2",
    date: "2026-12-10",
    changes: [
      improve("Trang đăng nhập: lớp phủ xanh nhẹ hơn để ảnh nền tươi và rõ hơn, sáng nhẹ quanh thẻ đăng nhập."),
    ],
  },
  {
    version: "2.4.1",
    date: "2026-12-10",
    changes: [
      improve(
        "Ô chọn ngày dùng lịch riêng cùng kiểu với ô chọn tháng/năm (đúng màu giao diện, kể cả giao diện tối); bấm lần nữa vào ô để đóng lịch.",
      ),
      improve("Ô chọn năm và ô chọn tháng ở trang chủ đổi sang dạng lưới giống ô chọn tháng ở các trang biểu đồ."),
      improve("Trang chủ dự án: bỏ nút \"Cấu hình\" và dòng giờ cập nhật ở đầu trang."),
    ],
  },
  {
    version: "2.4.0",
    date: "2026-12-10",
    changes: [
      add(
        "Mọi danh sách dữ liệu đều có phân trang và ô chọn số dòng mỗi trang (10/20/50/100); lựa chọn được ghi nhớ riêng cho từng danh sách.",
      ),
      add(
        "Vùng bản tin lỗi ở trang Gateway lật trang ngay trên máy chủ, xem được tới 10.000 bản tin mới nhất thay vì chỉ vài dòng gần nhất.",
      ),
      improve(
        "Áp dụng cho: dự án, đồng hồ, tài khoản, hệ số phát thải, điểm đo, loại điểm đo, model đồng hồ, danh sách bị chặn đăng nhập, nguồn phát thải, cảnh báo, tài khoản khách hàng và bảng số liệu biểu đồ.",
      ),
    ],
  },
  {
    version: "2.3.3",
    date: "2026-12-10",
    changes: [
      improve("Trang đăng nhập: ảnh nền phủ lại tông xanh đậm của thương hiệu thay cho lớp phủ đen."),
    ],
  },
  {
    version: "2.3.2",
    date: "2026-12-10",
    changes: [
      improve(
        "Cấu hình website: bỏ mục \"Logo nền tối\" (trang đăng nhập mới dùng logo thường trên thẻ nền trắng); ô xem trước trang đăng nhập và tên các ô chữ của trang đăng nhập cập nhật theo bố cục mới.",
      ),
    ],
  },
  {
    version: "2.3.1",
    date: "2026-12-10",
    changes: [
      improve(
        "Trang đăng nhập bố cục mới: ảnh nền phủ toàn màn hình, thẻ đăng nhập ở giữa với logo, khẩu hiệu và ô nhập gọn hơn; số hotline, email hỗ trợ và bản quyền gom vào thanh dưới đáy.",
      ),
    ],
  },
  {
    version: "2.3.0",
    date: "2026-12-10",
    changes: [
      add(
        "Giao diện tối: nút mặt trăng/mặt trời ở thanh trên cùng (trang quản trị và trang dự án) để chuyển giữa giao diện sáng và tối. Lựa chọn được nhớ trên từng máy, mặc định vẫn là giao diện sáng.",
      ),
      improve(
        "Điện thoại: thanh trên cùng của trang dự án gọn hơn (nút quay lại và đăng xuất chỉ hiện biểu tượng) để tên dự án không bị che.",
      ),
    ],
  },
  {
    version: "2.2.0",
    date: "2026-12-10",
    changes: [
      improve(
        "Giao diện mới (giai đoạn 3): các trang quản trị (danh sách dự án, đồng hồ, gateway, các thư viện, hệ số phát thải, người dùng, cấu hình website, tạo/sửa và cấu hình dự án) dùng chung bộ màu xanh ngọc nền sáng như trang dự án; nút chính và nút đang chọn thống nhất màu xanh thương hiệu, chữ nhỏ nâng lên tối thiểu 12px. Nội dung và chức năng giữ nguyên.",
      ),
    ],
  },
  {
    version: "2.1.0",
    date: "2026-12-10",
    changes: [
      improve(
        "Giao diện mới (giai đoạn 2): các trang của dự án (Trang chủ, Sơ đồ, Biểu đồ, Chi phí, Khí nhà kính, Cảnh báo, Báo cáo, Cấu hình) dùng chung bộ màu xanh ngọc nền sáng; nút đang chọn đổi sang màu xanh thương hiệu, chữ nhỏ được nâng lên tối thiểu 12px cho dễ đọc. Nội dung và chức năng giữ nguyên.",
      ),
    ],
  },
  {
    version: "2.0.0",
    date: "2026-12-09",
    changes: [
      improve(
        "Giao diện mới (giai đoạn 1): bộ màu xanh ngọc nền sáng thống nhất cho toàn hệ thống; làm mới trang đăng nhập, thanh menu và thanh trên cùng của trang quản trị, thanh điều hướng của trang dự án, hộp xác nhận, danh sách chọn và thông báo. Chỉ thay đổi kiểu dáng, nội dung và chức năng giữ nguyên.",
      ),
    ],
  },
  {
    version: "1.22.2",
    date: "2026-12-09",
    changes: [
      fix(
        "Số liệu đồng hồ bị lưu hai lần lệch nhau vài giây (đồ thị và file xuất Excel có giá trị lặp, có chỗ chỉ số lùi gây chênh lệch âm): mỗi bản tin nay chỉ lưu một lần theo giờ đo của gateway. Hệ thống tự dọn các bản lưu trùng trong 30 ngày gần nhất và tính lại số liệu tổng hợp 15 phút tương ứng.",
      ),
    ],
  },
  {
    version: "1.22.1",
    date: "2026-12-09",
    changes: [
      improve(
        "Biểu giá bậc thang: cột \"Từ\" và nhãn bậc ghi theo cách của EVN, bậc sau bắt đầu bằng mức cuối bậc trước + 1 (VD bậc 1: 0–100, bậc 2: 101–200, bậc cuối: từ 701 trở lên). Cách tính tiền không đổi.",
      ),
    ],
  },
  {
    version: "1.22.0",
    date: "2026-12-09",
    changes: [
      add(
        "Trạng thái dự án \"Tạm dừng\" nay có tác dụng: hệ thống vẫn ghi số liệu nhưng không phát sinh cảnh báo mới và không gửi thông báo; trang dự án hiện dải báo đang tạm dừng. Chuyển lại \"Hoạt động\" là cảnh báo chạy tiếp. Ô chọn trạng thái có ghi chú tác dụng của từng trạng thái.",
      ),
    ],
  },
  {
    version: "1.21.6",
    date: "2026-12-09",
    changes: [
      fix(
        "Thư viện cảnh báo: mẫu đã xoá hết dòng cảnh báo nay giữ đúng trạng thái trống khi mở lại, không còn tự hiện lại một dòng trống (dự án áp mẫu này sẽ không có cảnh báo cho loại điểm đo đó).",
      ),
    ],
  },
  {
    version: "1.21.5",
    date: "2026-12-09",
    changes: [
      fix(
        "Dự án chưa từng có biểu giá điện: biểu giá đầu tiên được áp dụng (từ mẫu hoặc tự nhập) nay tính cho toàn bộ số liệu, không còn tự chèn biểu giá khung giờ EVN mặc định cho các ngày trước ngày áp dụng (trước đây dự án tính theo bậc thang vẫn hiện thêm các khung Bình thường/Thấp điểm/Cao điểm).",
      ),
    ],
  },
  {
    version: "1.21.4",
    date: "2026-12-09",
    changes: [
      improve("Xóa điểm đo đang hoặc đã từng gắn đồng hồ: hộp xác nhận cảnh báo rõ dự án sẽ mất toàn bộ số liệu của điểm đo (kể cả các tháng trước), hướng dẫn dùng \"Gỡ đồng hồ\" nếu muốn chuyển đồng hồ sang dự án khác mà vẫn giữ số liệu, và phải tick \"Tôi hiểu\" mới xóa được."),
    ],
  },
  {
    version: "1.21.3",
    date: "2026-12-09",
    changes: [
      fix("Đồng hồ gỡ khỏi một dự án rồi gắn sang dự án khác: dự án mới chỉ nhận số liệu, giá trị tức thời và cảnh báo từ lúc gắn; số liệu trước đó vẫn thuộc dự án cũ. Mốc gắn / gỡ tính tròn theo khung 15 phút (VD gắn lúc 10:46 thì tính từ 11:00) để hai dự án không chồng lấn. Đồng hồ lắp mới chưa từng gắn ở đâu vẫn giữ số liệu gửi về trước khi khai báo."),
      fix("Cảnh báo mất kết nối / vượt ngưỡng không còn đánh giá trên số liệu trước lúc gắn đồng hồ. Điểm đo đang gắn đồng hồ đã gỡ từ dự án khác được tự đặt lại mốc và dọn cảnh báo cũ."),
      fix("Dự án chưa có đồng hồ nào không còn hiện cảnh báo gateway của các dự án khác trong Nhật ký cảnh báo."),
    ],
  },
  {
    version: "1.21.2",
    date: "2026-12-09",
    changes: [
      fix("Trang Cấu hình cảnh báo của dự án chỉ hiện giá trị tức thời, cảnh báo và ngưỡng Min / Max của các đồng hồ thuộc dự án đó (trước đây hiện của mọi gateway, kể cả ở dự án mới chưa có đồng hồ)."),
      fix("Ngưỡng cảnh báo tức thời đặt ở một dự án chỉ áp dụng cho đồng hồ của dự án đó, không còn kiểm cả đồng hồ của dự án khác. Ngưỡng đã lưu trước đây được tự chuyển về đúng từng dự án."),
      improve("Bảng ngưỡng đang kích hoạt gộp các đồng hồ cùng tham số, cùng ngưỡng thành một dòng."),
    ],
  },
  {
    version: "1.21.1",
    date: "2026-12-07",
    changes: [
      improve("Nút xoá dòng ở bảng khung giờ, bậc thang, nhóm khung giờ, mã cảnh báo gateway, bảng nhập khí nhà kính và cột báo cáo đổi từ dấu \"×\" nhỏ sang nút thùng rác có viền, dễ thấy hơn và giống các trang khác."),
    ],
  },
  {
    version: "1.21.0",
    date: "2026-12-07",
    changes: [
      add("Biểu giá điện theo khung giờ: chọn mỗi ngày trong tuần (Thứ 2 … Chủ nhật) dùng những khung giờ nào để tính tiền, VD Thứ 2 – Thứ 6 dùng 3 khung, Thứ 7 và Chủ nhật dùng khung \"Cả ngày\". Bảng \"Lịch áp dụng theo ngày\" ở Thư viện chi phí và Cấu hình → Chi phí, có nút \"Giống Thứ 2\" và báo ngày nào còn thiếu giờ hoặc trùng giờ."),
      improve("Thay ô \"Chủ nhật\" của từng khung giờ bằng lịch áp dụng theo ngày. Biểu giá đã lưu vẫn tính như cũ."),
    ],
  },
  {
    version: "1.20.0",
    date: "2026-12-07",
    changes: [
      add("Cảnh báo tức thời firmware mới (Alarm_T / Alarm_C / Alarm_V / Alarm_D): hệ thống đọc loại (Pickup / Dropout), mã cảnh báo, giá trị và thời điểm cảnh báo do đồng hồ gửi. Cùng một cảnh báo gửi lặp trong nhiều bản tin chỉ ghi một lần."),
      add("Trang mới Cấu hình → Mã cảnh báo gateway: khai báo mã số tương ứng với tên cảnh báo và đơn vị (giống mã MT / MM), thêm / sửa / xoá được. Đổi tên thì cảnh báo đã ghi cũng hiện theo tên mới. Thư viện cảnh báo chọn mã theo bảng này."),
      fix("Cảnh báo tức thời từ gateway không hiện trong Nhật ký cảnh báo của dự án. Cảnh báo Dropout (hết vượt ngưỡng) hiện là Bình thường và không tính vào số cảnh báo ở Trang chủ."),
      fix("Các trường cảnh báo không còn bị lưu nhầm thành thông số đo."),
    ],
  },
  {
    version: "1.19.0",
    date: "2026-12-07",
    changes: [
      add("Biểu giá bậc thang theo sản lượng tháng (như giá điện sinh hoạt): VD 0–100 kWh một giá, 100–200 kWh giá khác, phần trên mức cuối một giá. Sản lượng đếm riêng cho từng điểm đo, sang tháng mới đếm lại từ 0. Chọn \"Theo khung giờ\" hoặc \"Bậc thang theo sản lượng tháng\" ở Thư viện chi phí và Cấu hình → Chi phí, áp dụng cho Điện, Nước và các loại khác."),
      add("Nhóm khung giờ tự thêm / bớt / đổi tên / đổi màu (không còn cố định Bình thường / Thấp điểm / Cao điểm). Biểu đồ điện năng, Chi phí, Báo cáo và Trang chủ thống kê theo các nhóm hoặc bậc đã đặt."),
      improve("Báo cáo tiêu hao và Báo cáo chi phí: khi dùng nhóm tự đặt hoặc bậc thang, các cột khung giờ được thay bằng cột theo từng nhóm / bậc."),
    ],
  },
  {
    version: "1.18.1",
    date: "2026-12-06",
    changes: [
      fix("Điện năng tiêu thụ khi đồng hồ reset chỉ số (cùng đồng hồ, chưa lập biên bản thay): trước đây bị tính thiếu nếu chỉ số sau reset chạy vượt lại mức cũ hoặc reset nằm giữa khung 15 phút. Nay tính theo từng bản tin: bản tin nhiễu (tụt rồi về lại ngay) bị bỏ, reset thật thì cộng nối tiếp, áp dụng cho Biểu đồ, Chi phí, Báo cáo, Trang chủ. Dữ liệu cũ được tính lại tự động trong nền."),
    ],
  },
  {
    version: "1.18.0",
    date: "2026-12-06",
    changes: [
      improve("Thư viện chi phí → Điện: bỏ chọn cấp điện áp và khung giờ cố định. Mỗi mẫu tự đặt tên (VD \"Biểu giá điện 2026 - Dưới 6 kV\") và tự thêm / sửa / xoá từng khung giờ với tên, giờ, nhóm (Bình thường / Thấp điểm / Cao điểm), có áp dụng Chủ nhật không và đơn giá, giống phần nước, khí. Mẫu mới có sẵn 4 khung theo lịch EVN để sửa."),
      add("Thêm đơn giá điện năng không xác định (phần điện năng tích lại khi mất dữ liệu, không biết thuộc khung giờ nào). Bỏ trống thì tính theo khung Bình thường."),
      improve("Cấu hình → Chi phí của dự án dùng cùng bảng khung giờ; trang Chi phí và Báo cáo tính tiền điện theo đúng các khung giờ đã đặt."),
    ],
  },
  {
    version: "1.17.0",
    date: "2026-12-06",
    changes: [
      add("Gateway: bản tin có số thứ tự (PN) trùng bản tin liền trước của cùng gateway bị coi là bản tin lỗi như sai CRC / MAC, không lưu số liệu, ghi vào vùng bản tin lỗi."),
      fix("Cấu hình → Cụm điểm đo: sửa được tên điểm đo."),
    ],
  },
  {
    version: "1.16.1",
    date: "2026-12-06",
    changes: [
      improve("Cấu hình → Cảnh báo / Chi phí của dự án: mẫu do quản trị viên gán, khách không tự chọn mẫu; khách vẫn sửa, thêm hoặc xoá ngưỡng (VD thêm cảnh báo quá áp)."),
      fix("Trang chủ: điểm đo có cảnh báo vượt ngưỡng chưa xử lý vừa xảy ra được tính là Cảnh báo ở ô Trạng thái thiết bị (trước đây về Bình thường ngay khi số đo nhích lại dưới ngưỡng)."),
    ],
  },
  {
    version: "1.16.0",
    date: "2026-12-06",
    changes: [
      add("Trang Cấu hình → Cảnh báo của dự án: sửa tên và ngưỡng Min / Max, thêm hoặc xoá ngưỡng ngay trong dự án; mẫu gốc của thư viện không bị ảnh hưởng."),
      fix("Xoá hoặc tắt ngưỡng cảnh báo của đồng hồ thì ngưỡng cũ không còn tiếp tục báo."),
    ],
  },
  {
    version: "1.15.1",
    date: "2026-12-06",
    changes: [
      improve("Cấu hình cảnh báo của dự án: có nút Lưu cấu hình và Huỷ thay đổi, không còn tự lưu từng ô; báo khi còn thay đổi chưa lưu."),
      fix("Chọn mẫu cảnh báo không có ngưỡng nào vẫn còn sót một dòng cảnh báo tham số gateway; nay bỏ hết cảnh báo của loại đó."),
    ],
  },
  {
    version: "1.15.0",
    date: "2026-12-06",
    changes: [
      add("Vùng bản tin lỗi trên trang Gateway: bản tin bị bỏ qua lưu riêng, có giới hạn dung lượng, đầy thì tự xoá bản cũ nhất."),
      improve("Bản tin gateway hợp lệ không còn lưu chung với bản tin lỗi."),
    ],
  },
  {
    version: "1.14.0",
    date: "2026-12-06",
    changes: [
      add("Xác thực bản tin gateway bằng mã MAC: chỉ lưu số liệu của bản tin hợp lệ; Admin nhập khoá và chọn chế độ ở trang Gateway."),
      fix("Bản tin firmware mới có thêm trường MAC bị báo sai CRC."),
    ],
  },
  {
    version: "1.13.4",
    date: "2026-12-05",
    changes: [
      improve("Biểu đồ: chọn nhiều điểm đo thì vẽ chung trên cùng một biểu đồ để so sánh (mỗi điểm đo một màu); có nút chuyển sang xem tách từng điểm đo."),
    ],
  },
  {
    version: "1.13.3",
    date: "2026-12-04",
    changes: [
      improve("Thư viện chi phí: thêm nút Lưu thay đổi luôn hiện khi cuộn, báo rõ khi còn thay đổi chưa lưu; hỏi lại trước khi chuyển mẫu."),
    ],
  },
  {
    version: "1.13.2",
    date: "2026-12-03",
    changes: [
      add("Công cụ giả lập tải cho đội kỹ thuật: nhiều gateway gửi dữ liệu cùng lúc."),
      fix("Cầu nối TCP: gửi lại khi kết nối tới máy chủ vừa bị đóng, tránh gateway không nhận được phản hồi."),
    ],
  },
  {
    version: "1.13.1",
    date: "2026-12-03",
    changes: [fix("Biểu đồ: chọn nhiều điểm đo thì hiện biểu đồ của tất cả điểm đo, không chỉ điểm đầu tiên.")],
  },
  {
    version: "1.13.0",
    date: "2026-12-03",
    changes: [
      add("Tiêu đề trên tab trình duyệt đổi theo trang đang mở."),
      improve("Nhóm Quản trị gồm Quản trị người dùng, Cấu hình website, About."),
      improve("Trang About: chỉ Admin xem lịch sử cập nhật."),
    ],
  },
  { version: "1.12.1", date: "2026-11-30", changes: [improve("Đổi tên Thư viện đồng hồ thành Thư viện đồng hồ (MM).")] },
  {
    version: "1.12.0",
    date: "2026-11-30",
    changes: [
      add("Trang About: phiên bản đang chạy và lịch sử cập nhật."),
      improve("Sắp xếp lại menu: Vận hành & giám sát, Cấu hình & Thư viện, Quản trị."),
    ],
  },
  { version: "1.11.1", date: "2026-11-30", changes: [improve("Bấm logo ở đầu menu để về trang chủ.")] },
  {
    version: "1.11.0",
    date: "2026-11-30",
    changes: [
      add("Cấu hình website: đổi tên, logo, favicon, trang đăng nhập, chân trang, chữ đầu tin cảnh báo."),
      improve("Gộp Cấu hình thông báo và Cấu hình phân quyền vào Cấu hình website."),
    ],
  },
  {
    version: "1.10.0",
    date: "2026-11-30",
    changes: [
      add("Trang chủ dự án thiết kế mới: card chỉ số, biểu đồ cột / ngang, biểu đồ tròn, so sánh tháng trước."),
      add("Cấu hình trang chủ riêng cho từng dự án, chọn dữ liệu thô hoặc đã xử lý, chọn điểm đo."),
    ],
  },
  {
    version: "1.9.0",
    date: "2026-11-30",
    changes: [
      add("Giới hạn số lần đăng nhập sai; Admin xem và gỡ chặn ở Quản trị người dùng."),
      improve("Siết kiểm tra quyền truy cập dữ liệu theo từng dự án."),
    ],
  },
  { version: "1.8.0", date: "2026-11-30", changes: [add("Trình thiết kế mẫu báo cáo kéo thả.")] },
  {
    version: "1.7.0",
    date: "2026-11-30",
    changes: [
      add("Cấu hình phân quyền: tạo vai trò và ma trận quyền Xem / Thêm / Sửa / Xoá."),
      add("Thông báo góc trên bên phải cho mọi thao tác thêm, sửa, xoá."),
    ],
  },
  {
    version: "1.6.0",
    date: "2026-11-30",
    changes: [
      add("Thư viện chi phí; chọn giờ, phút tự do cho khung giờ tính tiền."),
      add("Công thức khí nhà kính nhiều cột, biểu đồ theo thông số của đồng hồ."),
      improve("Trang cảnh báo gọn lại; mẫu cảnh báo mới bắt đầu bằng một dòng."),
      fix("Treo trang khi nhập ngưỡng trong Thư viện cảnh báo."),
    ],
  },
  {
    version: "1.5.0",
    date: "2026-11-28",
    changes: [
      add("Hỗ trợ đồng hồ nước và các loại khác, thư viện mẫu theo từng loại."),
      add("Nhận dữ liệu từ gateway dùng kết nối TCP."),
      improve("Giao diện điện thoại."),
    ],
  },
  {
    version: "1.4.0",
    date: "2026-11-25",
    changes: [
      add("Thư viện cảnh báo và thư viện mẫu báo cáo dùng chung theo loại điểm đo."),
      add("Admin gỡ đồng hồ khỏi điểm đo / dự án."),
      improve("Khoá chỉnh sửa đồng hồ đang gắn vào dự án; chỉ chọn đồng hồ từ thư viện."),
      improve("Bổ sung tham số biểu đồ và phần Điện năng."),
      fix("Ngày bắt đầu áp dụng biểu giá không áp ngược về quá khứ."),
    ],
  },
  {
    version: "1.3.0",
    date: "2026-11-20",
    changes: [
      add("Biên bản thay đồng hồ, cảnh báo theo từng điểm đo."),
      add("Cấu hình báo cáo cho dự án; phần điện năng không xác định khung giờ."),
    ],
  },
  {
    version: "1.2.0",
    date: "2026-11-17",
    changes: [
      add("Danh mục loại đồng hồ, người quản lý dự án, gửi cảnh báo thật."),
      add("Trang thông tin dự án, trạng thái từng điểm đo."),
      improve("Tối ưu tải dữ liệu."),
    ],
  },
  {
    version: "1.1.0",
    date: "2026-11-15",
    changes: [
      add("Sơ đồ một sợi kiểu SCADA, phân cấp vai trò quản trị."),
      add("Chuông thông báo dự án; xoá dự án cần Admin khác duyệt."),
      improve("Đổi tên hệ thống thành DTS."),
    ],
  },
  {
    version: "1.0.0",
    date: "2026-11-08",
    changes: [
      add("Bản đầu tiên trên máy chủ chính thức: báo cáo, cảnh báo, sơ đồ, biểu đồ, khí nhà kính, chi phí."),
      add("Đồng bộ dữ liệu gateway tự động."),
    ],
  },
];

