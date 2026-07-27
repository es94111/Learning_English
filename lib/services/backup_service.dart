import 'dart:convert';
import 'dart:io';

import 'package:file_picker/file_picker.dart';
import 'package:intl/intl.dart';
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';
import 'package:share_plus/share_plus.dart';

import '../data/learning_repository.dart';

class BackupService {
  BackupService(this._repository);

  final LearningRepository _repository;

  Future<File> createBackupFile() async {
    final directory = await getApplicationDocumentsDirectory();
    final stamp = DateFormat('yyyyMMdd-HHmmss').format(DateTime.now());
    final file = File(p.join(directory.path, 'lingualoop-$stamp.json'));
    await file.writeAsString(
      const JsonEncoder.withIndent(
        '  ',
      ).convert(await _repository.exportData()),
      flush: true,
    );
    return file;
  }

  Future<String> exportAndShare() async {
    final file = await createBackupFile();
    await SharePlus.instance.share(
      ShareParams(text: 'LinguaLoop 本機學習資料備份', files: [XFile(file.path)]),
    );
    return file.path;
  }

  Future<bool> pickAndImport() async {
    final result = await FilePicker.pickFiles(
      type: FileType.custom,
      allowedExtensions: ['json'],
    );
    if (result == null || result.files.isEmpty) return false;
    final path = result.files.single.path;
    if (path == null) throw const FileSystemException('無法讀取所選檔案');
    final text = await File(path).readAsString();
    final decoded = jsonDecode(text);
    if (decoded is! Map) {
      throw const FormatException('備份內容格式錯誤');
    }
    await createBackupFile();
    await _repository.importData(Map<String, Object?>.from(decoded));
    return true;
  }
}
