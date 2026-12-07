type Question = {
  prompt: string;
  translation: string;
  options?: readonly number[];
  figure?: "triangles";
};

type Section = {
  name: "arithmetic" | "shapes" | "logic" | "geometry" | "combinations";
  questions: readonly Question[];
};

// Local UI fixtures. Imported paper content and answer keys belong to later phases.
export const sampleSections: readonly Section[] = [
  { name: "arithmetic", questions: [
    { prompt: "What is 17 + 8?", translation: "17 + 8 bằng bao nhiêu?", options: [21, 23, 25, 27, 29] },
    { prompt: "Lan had 36 beads. She gave away 9. How many are left?", translation: "Lan có 36 hạt, rồi cho đi 9 hạt. Lan còn bao nhiêu hạt?", options: [25, 26, 27, 28, 29] },
    { prompt: "There are 4 bags with 5 marbles in each. How many marbles are there?", translation: "Có 4 túi, mỗi túi chứa 5 viên bi. Có tất cả bao nhiêu viên bi?" },
    { prompt: "Which number is 7 more than 24?", translation: "Số nào lớn hơn 24 là 7 đơn vị?", options: [17, 24, 29, 31, 32] },
    { prompt: "Add 12, 16, and 8.", translation: "Cộng 12, 16 và 8.", options: [34, 36, 38, 40, 42] },
  ] },
  { name: "shapes", questions: [
    { prompt: "There are three triangles and two squares. How many shapes are there?", translation: "Có ba hình tam giác và hai hình vuông. Có tất cả bao nhiêu hình?", options: [2, 3, 4, 5, 6] },
    { prompt: "How many corners do two separate triangles have altogether?", translation: "Hai hình tam giác rời nhau có tổng cộng bao nhiêu đỉnh?", options: [3, 4, 5, 6, 7] },
    { prompt: "A shape has four equal sides and four square corners. How many sides does it have?", translation: "Một hình có bốn cạnh bằng nhau và bốn góc vuông. Hình đó có bao nhiêu cạnh?" },
    { prompt: "Look at the picture below. How many triangles are there in total?", translation: "Nhìn hình bên dưới. Có tất cả bao nhiêu hình tam giác?", options: [6, 8, 10, 12, 14], figure: "triangles" },
    { prompt: "Minh drew 4 triangles. Each one has 3 sides. How many sides did Minh draw?", translation: "Minh vẽ 4 hình tam giác. Mỗi hình có 3 cạnh. Minh đã vẽ bao nhiêu cạnh?", options: [7, 9, 10, 12, 16] },
  ] },
  { name: "logic", questions: [
    { prompt: "What comes next in this pattern: 2, 5, 8, 11?", translation: "Số nào đứng tiếp theo trong dãy: 2, 5, 8, 11?", options: [12, 13, 14, 15, 16] },
    { prompt: "Mai is before An in line. An is before Tâm. How many of them are before Tâm?", translation: "Mai xếp trước An. An xếp trước Tâm. Có mấy bạn xếp trước Tâm?" },
    { prompt: "What comes next: 3, 6, 12, 24?", translation: "Số nào đứng tiếp theo: 3, 6, 12, 24?", options: [27, 30, 36, 42, 48] },
    { prompt: "A red card comes after every 2 blue cards. How many cards are in one repeating group?", translation: "Sau mỗi 2 thẻ xanh có một thẻ đỏ. Mỗi nhóm lặp lại có bao nhiêu thẻ?", options: [1, 2, 3, 4, 5] },
    { prompt: "Which number is odd: 14, 18, 21, 26, or 30?", translation: "Số nào là số lẻ: 14, 18, 21, 26 hay 30?", options: [14, 18, 21, 26, 30] },
  ] },
  { name: "geometry", questions: [
    { prompt: "One side of a square is 5 cm long. What is its perimeter in centimetres?", translation: "Một hình vuông có cạnh dài 5 cm. Chu vi tính theo xăng-ti-mét là bao nhiêu?", options: [10, 15, 20, 25, 30] },
    { prompt: "How many faces does a cube have?", translation: "Hình lập phương có bao nhiêu mặt?", options: [4, 5, 6, 7, 8] },
    { prompt: "A rectangle is 6 cm long and 3 cm wide. What is its perimeter in centimetres?", translation: "Một hình chữ nhật dài 6 cm, rộng 3 cm. Chu vi tính theo xăng-ti-mét là bao nhiêu?" },
    { prompt: "How many right angles are in two rectangles?", translation: "Hai hình chữ nhật có tổng cộng bao nhiêu góc vuông?", options: [2, 4, 6, 8, 10] },
    { prompt: "One side of an equilateral triangle is 4 cm. What is its perimeter in centimetres?", translation: "Một hình tam giác đều có cạnh dài 4 cm. Chu vi tính theo xăng-ti-mét là bao nhiêu?", options: [8, 10, 12, 14, 16] },
  ] },
  { name: "combinations", questions: [
    { prompt: "An has 2 hats and 3 shirts. How many different hat-and-shirt outfits can An make?", translation: "An có 2 chiếc mũ và 3 chiếc áo. An có thể tạo bao nhiêu bộ gồm một mũ và một áo?", options: [3, 4, 5, 6, 7] },
    { prompt: "There are 3 drinks and 2 snacks to choose from. In how many ways can you choose one of each?", translation: "Có 3 loại đồ uống và 2 món ăn nhẹ. Có bao nhiêu cách chọn mỗi loại một món?" },
    { prompt: "How many different two-digit numbers can you make using 1 and 2 without repeating a digit?", translation: "Có thể lập được bao nhiêu số có hai chữ số từ 1 và 2 mà không lặp chữ số?", options: [1, 2, 3, 4, 5] },
    { prompt: "Choose one fruit from 4 fruits and one plate from 2 plates. How many choices are possible?", translation: "Chọn một quả trong 4 quả và một đĩa trong 2 đĩa. Có bao nhiêu cách chọn?", options: [4, 5, 6, 7, 8] },
    { prompt: "There are 2 ways to get to school and 2 ways to get home. How many trips to school and back can you make?", translation: "Có 2 đường đi đến trường và 2 đường về. Có bao nhiêu cách chọn một đường đi và một đường về?", options: [2, 3, 4, 5, 6] },
  ] },
];

export const sampleQuestions = sampleSections.flatMap(({ name, questions }, sectionIndex) =>
  questions.map((question) => ({ ...question, section: name, sectionNumber: sectionIndex + 1 })));
