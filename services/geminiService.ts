
import { GoogleGenAI, Type, GenerateContentResponse } from "@google/genai";
import { Question, Difficulty, LessonConfig, Lesson } from "../types";

const getSafeApiKey = () => {
  try { return process.env.API_KEY || ''; } catch (e) { return ''; }
};

const ai = new GoogleGenAI({ apiKey: getSafeApiKey() });

function cleanJsonResponse(text: string): string {
  return text.replace(/```json/g, "").replace(/```/g, "").trim();
}

/**
 * Lấy toàn bộ dữ liệu JSON của một khối lớp
 */
export async function fetchGradeData(grade: string): Promise<Record<string, Lesson[]>> {
  try {
    const response = await fetch(`./grade-${grade}.json`);
    if (!response.ok) throw new Error("Không tìm thấy dữ liệu lớp học");
    return await response.json();
  } catch (error) {
    console.error(`Lỗi tải dữ liệu khối lớp ${grade}:`, error);
    return {};
  }
}

/**
 * Lấy danh sách bài học của một môn học cụ thể trong khối lớp
 */
export async function fetchLessons(subject: string, grade: string): Promise<Lesson[]> {
  const data = await fetchGradeData(grade);
  return data[subject] || [];
}

export async function generateQuestions(config: LessonConfig): Promise<Question[]> {
  // Sử dụng cả tên bài và tóm tắt để AI có ngữ cảnh chính xác nhất
  const lessonContexts = config.lessons.map(l => `[${l.lesson}]: ${l.summary}`).join("\n");
  
  const lessonSource = config.lessons.length > 0 
    ? `Dựa trên nội dung các bài học sau:\n${lessonContexts}` 
    : `Dựa TRÊN DUY NHẤT nội dung tài liệu sau: ${config.content}`;

  const prompt = `Bạn là chuyên gia khảo thí giáo dục chuyên nghiệp IVS SmartTest AI.
  
  YÊU CẦU QUAN TRỌNG NHẤT: BẠN PHẢI TẠO CHÍNH XÁC ${config.numQuestions} CÂU HỎI. 

  NGUỒN DỮ LIỆU ĐỂ TẠO CÂU HỎI:
  ${lessonSource}

  CẤU HÌNH CHI TIẾT:
  - Môn: ${config.subject}, Khối: ${config.grade}, Độ khó: ${config.difficulty}.
  - Số lượng yêu cầu: ${config.numQuestions} câu hỏi.

  QUY TẮC HIỂN THỊ:
  - VĂN BẢN: Dùng Unicode cho các ký hiệu (x², H₂O, √). Tuyệt đối không dùng LaTeX trong phần text.
  - PHONG CÁCH HÌNH ẢNH (imagePrompt):
    + Mô tả một sơ đồ, hình vẽ hoặc minh họa tối giản.
    + Tập trung vào các thực thể, mối quan hệ, hoặc cấu trúc có thể biểu diễn qua hình khối.
    + Đây là mô tả để hệ thống AI vẽ sơ đồ Vector (SVG).

  TRẢ VỀ: Một mảng JSON gồm đúng ${config.numQuestions} phần tử.
  Định dạng mỗi phần tử: { text, options (mảng 4), correctIndex (0-3), explanation, imagePrompt }.`;

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-3-flash-preview',
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              text: { type: Type.STRING },
              options: { type: Type.ARRAY, items: { type: Type.STRING } },
              correctIndex: { type: Type.NUMBER },
              explanation: { type: Type.STRING },
              imagePrompt: { type: Type.STRING }
            },
            required: ["text", "options", "correctIndex", "explanation", "imagePrompt"]
          }
        }
      }
    });

    const rawData = JSON.parse(cleanJsonResponse(response.text || '[]'));
    
    return rawData.map((q: any, index: number) => ({
      ...q,
      subject: config.subject,
      grade: config.grade,
      id: `q-${index}-${Date.now()}`
    }));
  } catch (error) {
    console.error("Lỗi tạo câu hỏi:", error);
    throw error;
  }
}

/**
 * Tạo hình ảnh Vector (SVG) cho câu hỏi thay vì bitmap
 */
export async function generateImageForQuestion(question: Question): Promise<string> {
  const subject = (question as any).subject || "Học tập";
  
  const prompt = `Bạn là chuyên gia thiết kế sơ đồ giáo dục và minh họa Vector (SVG).
  Nhiệm vụ: Tạo mã nguồn SVG cho hình minh họa môn ${subject}.
  
  MÔ TẢ HÌNH ẢNH: ${question.imagePrompt}
  CÂU HỎI LIÊN QUAN: "${question.text}"
  
  YÊU CẦU KỸ THUẬT NGHIÊM NGẶT:
  1. CHỈ TRẢ VỀ MÃ NGUỒN <svg>...</svg>. Tuyệt đối không có văn bản giải thích, không nằm trong khối markdown.
  2. Phong cách: 2D Flat Design, tối giản, nét vẽ sạch sẽ, chuyên nghiệp như trong SGK.
  3. Màu sắc: Sử dụng Palette màu hiện đại (indigo, slate, emerald, amber), độ tương phản cao.
  4. Đảm bảo thuộc tính viewBox="0 0 400 400" và width="100%" height="auto" để responsive.
  5. Nếu có chữ trong hình, hãy sử dụng thẻ <text> với font-family="Quicksand, sans-serif".
  6. Tuyệt đối KHÔNG sử dụng thẻ <image> (bitmap), KHÔNG sử dụng filter mờ (blur) để đảm bảo dung lượng cực nhẹ.`;

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-3-flash-preview',
      contents: prompt,
    });
    
    let svgCode = response.text || "";
    // Loại bỏ các khối markdown nếu AI tự ý thêm vào
    svgCode = svgCode.replace(/```svg/g, "").replace(/```html/g, "").replace(/```/g, "").trim();
    
    if (!svgCode.includes("<svg")) {
      throw new Error("Không tạo được mã SVG hợp lệ");
    }

    // Mã hóa SVG sang Base64 để nhúng vào thẻ img an toàn (hỗ trợ cả tiếng Việt Unicode)
    const encoded = btoa(encodeURIComponent(svgCode).replace(/%([0-9A-F]{2})/g, (match, p1) => 
      String.fromCharCode(parseInt(p1, 16))
    ));
    
    return `data:image/svg+xml;base64,${encoded}`;
  } catch (error) {
    console.error("Lỗi tạo hình ảnh Vector:", error);
    // Trả về một SVG dự phòng (Placeholder) khi có lỗi
    const placeholderSvg = `<svg width="400" height="400" viewBox="0 0 400 400" xmlns="http://www.w3.org/2000/svg"><rect width="400" height="400" fill="#f8fafc"/><text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" font-family="sans-serif" font-size="14" fill="#cbd5e1">Sơ đồ minh họa ${subject}</text></svg>`;
    return `data:image/svg+xml;base64,${btoa(placeholderSvg)}`;
  }
}

export async function generateAdvice(score: number, total: number, subject: string, grade: string, lessons: Lesson[]): Promise<string> {
  const lessonsContext = lessons.length > 0 
    ? `Các bài học: ${lessons.map(l => l.lesson).join(", ")}. Tóm tắt: ${lessons.map(l => l.summary).join("; ")}`
    : `Nội dung: Tài liệu cá nhân.`;

  const prompt = `Bạn là giáo viên IVS SmartTest AI môn ${subject}. Học sinh đạt ${score}/${total} câu đúng.
  Ngữ cảnh: ${lessonsContext}
  
  YÊU CẦU NHẬN XÉT THỰC CHẤT:
  1. Dựa vào tóm tắt bài học và điểm số, đánh giá thực chất lỗ hổng kiến thức hoặc điểm mạnh.
  2. Lời khuyên cực kỳ chuyên môn và cụ thể cho các bài học trên. 
  3. Không sáo rỗng. Tối đa 3-4 câu.`;

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-3-flash-preview',
      contents: prompt,
      config: { thinkingConfig: { thinkingBudget: 0 } }
    });
    return response.text || "Kết quả cho thấy bạn cần rà soát lại các khái niệm cơ bản.";
  } catch (error) {
    return "Hãy tập trung ôn tập các nội dung trọng tâm của bài học.";
  }
}
