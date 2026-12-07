export type Locale = "vi" | "en";

export const defaultLocale: Locale = "vi";

export function isLocale(value: unknown): value is Locale {
  return value === "vi" || value === "en";
}

export const vi = {
  chooseLanguage: "Ngôn ngữ giao diện", vietnamese: "Tiếng Việt", english: "Tiếng Anh",
  welcome: "Luyện đề toán TIMO", openFamily: "Chọn người học", skip: "Đến nội dung chính",
  sampleOnly: "Dữ liệu mẫu. Tải lại trang sẽ xóa các thay đổi.",
  familyTitle: "Hôm nay ai học nào?", familyPrompt: "Chạm vào tên của con để bắt đầu",
  emptyFamily: "Chưa có hồ sơ học. Hãy thêm một hồ sơ mẫu để bắt đầu.",
  parentMode: "Khu vực bố mẹ", childMode: "Về chế độ của con", switchLearner: "Đổi người học",
  grade: "Lớp", studyDays: "ngày học", stars: "sao", addLearner: "Thêm con",
  addTitle: "Thêm hồ sơ học", nickname: "Tên gọi của con", nicknameHint: "Dùng tên mẫu, tối đa 20 ký tự.",
  nicknameMissing: "Vui lòng nhập tên gọi của con.", nicknameLong: "Tên gọi tối đa 20 ký tự.",
  nicknameDuplicate: "Tên gọi này đã được dùng trong gia đình.", chooseGrade: "Chọn lớp",
  gradeMissing: "Vui lòng chọn lớp.", cancel: "Hủy", addProfile: "Thêm hồ sơ mẫu",
  childArea: "Góc học của con", parentArea: "Góc của bố mẹ", home: "Trang chủ", papers: "Đề thi",
  reviewTogether: "Ôn lại cùng con", vocabulary: "Từ vựng toán", garden: "Vườn sao",
  overview: "Tổng quan", pendingReview: "Chờ xem lại", history: "Lịch sử", settings: "Gia đình & cài đặt",
  sampleParent: "Mẹ Na", accountSettings: "Cài đặt tài khoản", accountAndData: "Tài khoản & dữ liệu",
  signOutDevice: "Kết thúc phiên đăng nhập trên thiết bị này",
  greeting: "Chào con", samplePaper: "Đề mẫu TIMO", qualifier: "Vòng Loại", paperNumber: "Đề 3",
  tryPaper: "Mở đề mẫu", tryMock: "Xem chế độ Thi thử", noPreviewData: "Chưa có dữ liệu cho mục này.",
  learnerUnavailable: "Không tìm thấy người học", attemptUnavailable: "Không tìm thấy bài làm mẫu",
  loading: "Đang tải…", somethingWrong: "Trang chưa tải được", tryAgain: "Thử lại", backToFamily: "Về trang chọn người học",
  practice: "Luyện tập", mock: "Thi thử", question: "Câu", questions: "Các câu", section: "Phần",
  arithmetic: "Số học", shapes: "Đếm hình", logic: "Logic", geometry: "Hình học", combinations: "Tổ hợp",
  choice: "Trắc nghiệm", shortText: "Tự luận ngắn", points: "điểm", translationToggle: "Hiện hoặc ẩn bản dịch tiếng Việt",
  figureDescription: "Một hình tam giác lớn có hai đoạn thẳng nối đỉnh với đáy và một đoạn thẳng nằm ngang.",
  translation: "Tiếng Việt", flag: "Xem lại sau", previous: "Câu trước", next: "Câu tiếp", exit: "Thoát",
  pause: "Tạm dừng", breakTitle: "Nghỉ một chút nhé", breakText: "Con có thể làm tiếp trên trang này khi sẵn sàng.",
  leaveMock: "Con muốn rời bài thi thử mẫu?", leavePreview: "Khi rời trang, các câu trả lời mẫu sẽ mất.",
  continue: "Làm tiếp", encouragement: "Con đang làm rất đều tay đấy!", reviewAnswers: "Xem lại bài làm",
  reviewPreview: "Các câu trả lời mẫu chỉ có trên trang này.", answered: "Đã làm", unanswered: "Chưa làm",
  remaining: "Còn trống", yourAnswer: "Câu trả lời của con", choiceGroup: "Các lựa chọn", hint: "Gợi ý",
  hideHint: "Ẩn gợi ý", openQuestion: "Đến câu", previewStatus: "Bài làm mẫu", missingFigure: "Hình chưa tải được",
  retryFigure: "Tải lại hình", offline: "Mất kết nối", offlineBody: "Kiểm tra kết nối của con rồi thử lại.",
  saveFailed: "Chưa lưu được thay đổi", saveFailedBody: "Giữ trang này mở trong khi thử lưu lại.",
  stale: "Bài đã thay đổi trên thiết bị khác", staleBody: "Tải lại bài trước khi tiếp tục.",
  reloadSaved: "Tải lại bài đã lưu", noGradePaper: "Chọn người học mẫu Na để mở đề mẫu Lớp 2.",
};

export type Messages = typeof vi;

const en: Messages = {
  chooseLanguage: "Interface language", vietnamese: "Vietnamese", english: "English",
  welcome: "Practise TIMO maths", openFamily: "Choose a learner", skip: "Skip to main content",
  sampleOnly: "Sample data. Reloading the page clears changes.",
  familyTitle: "Who’s learning today?", familyPrompt: "Tap your name to get started",
  emptyFamily: "There are no learner profiles yet. Add a sample profile to get started.",
  parentMode: "Parent area", childMode: "Back to learner mode", switchLearner: "Switch learner",
  grade: "Grade", studyDays: "study days", stars: "stars", addLearner: "Add learner",
  addTitle: "Add a learner profile", nickname: "Learner nickname", nicknameHint: "Use a sample name of up to 20 characters.",
  nicknameMissing: "Enter a nickname for the learner.", nicknameLong: "Use no more than 20 characters.",
  nicknameDuplicate: "This nickname is already in use in your family.", chooseGrade: "Choose a grade",
  gradeMissing: "Choose a grade.", cancel: "Cancel", addProfile: "Add sample profile",
  childArea: "Learner space", parentArea: "Parent space", home: "Home", papers: "Papers",
  reviewTogether: "Review together", vocabulary: "Maths vocabulary", garden: "Star garden",
  overview: "Overview", pendingReview: "Pending review", history: "History", settings: "Family & settings",
  sampleParent: "Sample parent", accountSettings: "Account settings", accountAndData: "Account & data",
  signOutDevice: "End your session on this device",
  greeting: "Hello", samplePaper: "Sample TIMO paper", qualifier: "Qualifier", paperNumber: "Paper 3",
  tryPaper: "Open sample paper", tryMock: "Preview Mock Exam", noPreviewData: "There’s no data for this section yet.",
  learnerUnavailable: "Learner not found", attemptUnavailable: "Sample attempt not found",
  loading: "Loading…", somethingWrong: "This page couldn’t load", tryAgain: "Try again", backToFamily: "Back to learner picker",
  practice: "Practice", mock: "Mock Exam", question: "Question", questions: "Questions", section: "Section",
  arithmetic: "Arithmetic", shapes: "Counting shapes", logic: "Logic", geometry: "Geometry", combinations: "Combinations",
  choice: "Multiple choice", shortText: "Short answer", points: "points", translationToggle: "Show or hide the Vietnamese translation",
  figureDescription: "A large triangle with two lines from the top to the base and one horizontal line.",
  translation: "Vietnamese", flag: "Look again", previous: "Previous", next: "Next question", exit: "Exit",
  pause: "Pause", breakTitle: "Take a little break", breakText: "You can continue on this page when you’re ready.",
  leaveMock: "Leave the sample Mock Exam?", leavePreview: "Your sample answers will be cleared when you leave this page.",
  continue: "Continue", encouragement: "You’re making steady progress!", reviewAnswers: "Review answers",
  reviewPreview: "Sample answers are only kept on this page.", answered: "Answered", unanswered: "Unanswered",
  remaining: "Blank", yourAnswer: "Your answer", choiceGroup: "Answer choices", hint: "Hint",
  hideHint: "Hide hint", openQuestion: "Go to question", previewStatus: "Sample attempt", missingFigure: "The figure couldn’t load",
  retryFigure: "Reload figure", offline: "You’re offline", offlineBody: "Check your connection and try again.",
  saveFailed: "Your changes couldn’t be saved", saveFailedBody: "Keep this page open while you retry the save.",
  stale: "This attempt changed on another device", staleBody: "Reload the attempt before continuing.",
  reloadSaved: "Reload saved attempt", noGradePaper: "Choose the sample learner Na to open the Grade 2 sample paper.",
};

export const messages: Record<Locale, Messages> = { vi, en };
