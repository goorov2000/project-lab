// All data stays in memory. Client uploads bytes to temporary storage.
&AtServer
Procedure OnCreateAtServer(Cancel, StandardProcessing)
    ThisObject.Title = "Сверка остатков КА и WMS";
    attributes = New Array;
    For Each name In StrSplit("KaName,WmsName,KaAddress,WmsAddress,Summary", ",") Do
        attributes.Add(New FormAttribute(name, New TypeDescription("String")));
    EndDo;
    attributes.Add(New FormAttribute("Differences", New TypeDescription("ValueTable")));
    attributes.Add(New FormAttribute("Errors", New TypeDescription("ValueTable")));
    For Each name In StrSplit("sku,warehouse,ka,wms,delta,reason", ",") Do
        attributes.Add(New FormAttribute(name, New TypeDescription("String"), "Differences"));
    EndDo;
    For Each name In StrSplit("file,sku,warehouse,reason", ",") Do
        attributes.Add(New FormAttribute(name, New TypeDescription("String"), "Errors"));
    EndDo;
    ChangeAttributes(attributes);
    AddField("KaName", "Файл КА", "KaName");
    AddButton("ChooseKa", "Выбрать CSV КА", "ChooseKa");
    AddField("WmsName", "Файл WMS", "WmsName");
    AddButton("ChooseWms", "Выбрать CSV WMS", "ChooseWms");
    AddButton("Reconcile", "Сверить", "Reconcile");
    AddField("Summary", "Итог", "Summary");
    AddTable("Differences", "Расхождения", "sku,warehouse,ka,wms,delta,reason", "Артикул,Склад,КА,WMS,Разница КА − WMS,Причина");
    AddTable("Errors", "Ошибки исходных данных", "file,sku,warehouse,reason", "Файл,Артикул,Склад,Причина");
    ThisObject.Summary = "Выберите два файла UTF-8 с BOM; данные в базу не записываются.";
EndProcedure

&AtServer
Procedure AddField(name, title, path)
    field = Items.Add(name, Type("FormField"));
    field.Type = FormFieldType.InputField;
    field.Title = title;
    field.DataPath = path;
    field.ReadOnly = True;
    field.HorizontalStretch = True;
    If path = "Summary" Then
        field.MultiLine = True;
        field.Height = 2;
        field.Width = 100;
    EndIf;
EndProcedure

&AtServer
Procedure AddButton(name, title, action)
    command = Commands.Add(name);
    command.Title = title;
    command.Action = action;
    button = Items.Add(name + "Button", Type("FormButton"));
    button.CommandName = name;
EndProcedure

&AtServer
Procedure AddTable(name, title, names, titles)
    table = Items.Add(name + "Table", Type("FormTable"));
    table.DataPath = name;
    table.Title = title;
    table.ReadOnly = True;
    table.Height = 5;
    table.VerticalStretch = False;
    table.HorizontalStretch = True;
    headers = StrSplit(titles, ",");
    index = 0;
    For Each column In StrSplit(names, ",") Do
        field = Items.Add(name + column, Type("FormField"), table);
        field.Type = FormFieldType.InputField;
        field.DataPath = name + "." + column;
        field.Title = headers[index];
        index = index + 1;
    EndDo;
EndProcedure

&AtClient
Procedure ChooseKa(Command)
    BeginPutFile(New NotifyDescription("AfterUpload", ThisObject, "KA"), , , True, UUID);
EndProcedure

&AtClient
Procedure ChooseWms(Command)
    BeginPutFile(New NotifyDescription("AfterUpload", ThisObject, "WMS"), , , True, UUID);
EndProcedure

&AtClient
Procedure AfterUpload(Result, Address, FileName, Side) Export
    If Not Result Then Return; EndIf;
    file = New File(FileName);
    If Side = "KA" Then
        ThisObject.KaAddress = Address;
        ThisObject.KaName = file.Name;
    Else
        ThisObject.WmsAddress = Address;
        ThisObject.WmsName = file.Name;
    EndIf;
EndProcedure

&AtClient
Procedure Reconcile(Command)
    ReconcileAtServer();
EndProcedure

&AtServer
Procedure AddError(file, sku, warehouse, reason)
    row = ThisObject.Errors.Add();
    row.file = file;
    row.sku = sku;
    row.warehouse = warehouse;
    row.reason = reason;
EndProcedure

&AtServer
Function ReadStock(address, file, excluded, fatal)
    rows = New Map;
    If address = "" Then
        AddError(file, "", "", "Файл не выбран");
        fatal = True;
        Return rows;
    EndIf;
    Try
        binary = GetFromTempStorage(address);
        If Left(Base64String(binary), 4) <> "77u/" Then
            Raise "Требуется UTF-8 с BOM";
        EndIf;
        text = GetStringFromBinaryData(binary, TextEncoding.UTF8);
        If Left(text, 1) = Char(65279) Then text = Mid(text, 2); EndIf;
        // Reject replacement decoding and any invalid UTF-8 by byte round-trip.
        If Base64String(GetBinaryDataFromString(text, TextEncoding.UTF8, True)) <> Base64String(binary) Then
            Raise "Некорректная кодировка UTF-8";
        EndIf;
    Except
        AddError(file, "", "", "Ошибка чтения или кодировки: требуется UTF-8 с BOM");
        fatal = True;
        Return rows;
    EndTry;
    text = StrReplace(text, Chars.CR, "");
    lines = StrSplit(text, Chars.LF, True);
    If lines.Count() > 0 And lines[lines.Count()-1] = "" Then lines.Delete(lines.Count()-1); EndIf;
    If lines.Count() = 0 Or lines[0] <> "sku;warehouse;qty" Then
        AddError(file, "", "", "Ожидается заголовок sku;warehouse;qty");
        fatal = True;
        Return rows;
    EndIf;
    For index = 1 To lines.Count()-1 Do
        fields = StrSplit(lines[index], ";", True);
        If fields.Count() <> 3 Then
            AddError(file, "", "", "Строка " + String(index+1) + ": ожидаются 3 поля");
            fatal = True;
            Continue;
        EndIf;
        sku = fields[0];
        warehouse = fields[1];
        If sku = "" Or warehouse = "" Then
            AddError(file, sku, warehouse, "Строка " + String(index+1) + ": пустой ключ");
            fatal = True;
            Continue;
        EndIf;
        // Length-prefixed composite stockKey cannot collide even if fields contain punctuation.
        stockKey = String(StrLen(sku)) + ":" + sku + warehouse;
        qtyText = fields[2];
        valid = qtyText <> "";
        For digit = 1 To StrLen(qtyText) Do
            If StrFind("0123456789", Mid(qtyText, digit, 1)) = 0 Then valid = False; EndIf;
        EndDo;
        If rows.Get(stockKey) <> Undefined Then
            AddError(file, sku, warehouse, "Повтор ключа");
            excluded.Insert(stockKey, True);
        EndIf;
        If Not valid Or StrLen(qtyText) > 38 Then
            AddError(file, sku, warehouse, "Количество должно быть целым неотрицательным числом (до 38 цифр)");
            excluded.Insert(stockKey, True);
            qty = 0;
        Else
            qty = Number(qtyText);
        EndIf;
        rows.Insert(stockKey, New Structure("sku,warehouse,qty", sku, warehouse, qty));
    EndDo;
    Return rows;
EndFunction

&AtServer
Procedure ReconcileAtServer()
    ThisObject.Differences.Clear();
    ThisObject.Errors.Clear();
    ThisObject.Summary = "";
    excluded = New Map;
    fatal = False;
    ka = ReadStock(ThisObject.KaAddress, ThisObject.KaName, excluded, fatal);
    wms = ReadStock(ThisObject.WmsAddress, ThisObject.WmsName, excluded, fatal);
    If fatal Then
        ThisObject.Summary = "Сверка отменена: ошибка чтения, структуры или кодировки CSV. Ошибок: " + String(ThisObject.Errors.Count());
        Return;
    EndIf;
    keys = New Map;
    For Each item In ka Do keys.Insert(item.Key, True); EndDo;
    For Each item In wms Do keys.Insert(item.Key, True); EndDo;
    matches = 0;
    For Each item In keys Do
        stockKey = item.Key;
        If excluded.Get(stockKey) <> Undefined Then Continue; EndIf;
        a = ka.Get(stockKey);
        b = wms.Get(stockKey);
        If a <> Undefined And b <> Undefined Then
            If a.qty = b.qty Then
                matches = matches + 1;
                Continue;
            EndIf;
        EndIf;
        row = ThisObject.Differences.Add();
        If a <> Undefined Then
            row.sku = a.sku;
            row.warehouse = a.warehouse;
            row.ka = Format(a.qty, "NG=0;NZ=0");
            row.reason = "Только КА";
        EndIf;
        If b <> Undefined Then
            row.sku = b.sku;
            row.warehouse = b.warehouse;
            row.wms = Format(b.qty, "NG=0;NZ=0");
            row.reason = "Только WMS";
        EndIf;
        If a <> Undefined And b <> Undefined Then
            row.reason = "Количество различается";
            row.delta = Format(a.qty - b.qty, "NG=0;NZ=0");
        EndIf;
    EndDo;
    table = FormAttributeToValue("Differences");
    table.Sort("sku, warehouse");
    ValueToFormAttribute(table, "Differences");
    ThisObject.Summary = "Расхождений: " + String(ThisObject.Differences.Count()) + "; совпадений: " + String(matches)
        + "; исключённых ключей: " + String(excluded.Count()) + "; ошибок: " + String(ThisObject.Errors.Count());
EndProcedure

// Explicit local acceptance mode. It invokes the SAME managed-form command twice.
// It is not used in normal interactive operation. /C "verify|absolute-directory"
&AtClient
Procedure OnOpen(Cancel)
    If Left(LaunchParameter, 7) <> "verify|" Then Return; EndIf;
    directory = Mid(LaunchParameter, 8);
    Try
        ThisObject.KaName = "ka_stock.csv";
        ThisObject.WmsName = "wms_stock.csv";
        ThisObject.KaAddress = PutToTempStorage(New BinaryData(directory + "/" + ThisObject.KaName), UUID);
        ThisObject.WmsAddress = PutToTempStorage(New BinaryData(directory + "/" + ThisObject.WmsName), UUID);
        Reconcile(Undefined);
        firstReport = GetReport();
        Reconcile(Undefined);
        secondReport = GetReport();
        probes = "";
        ThisObject.WmsAddress = PutToTempStorage(GetBinaryDataFromString("sku;warehouse;qty" + Chars.LF, TextEncoding.UTF8, False), UUID);
        Reconcile(Undefined);
        probes = probes + "MISSING BOM (previous tables replaced)" + Chars.LF + GetReport() + Chars.LF;
        ThisObject.WmsAddress = PutToTempStorage(GetBinaryDataFromString("bad;warehouse;qty" + Chars.LF, TextEncoding.UTF8, True), UUID);
        Reconcile(Undefined);
        probes = probes + "BAD HEADER" + Chars.LF + GetReport() + Chars.LF;
        ThisObject.WmsAddress = PutToTempStorage(GetBinaryDataFromString("sku;warehouse;qty" + Chars.LF + "01;A;1;extra", TextEncoding.UTF8, True), UUID);
        Reconcile(Undefined);
        probes = probes + "BAD COLUMNS" + Chars.LF + GetReport() + Chars.LF;
        ThisObject.KaAddress = PutToTempStorage(GetBinaryDataFromString("sku;warehouse;qty" + Chars.LF + "0001;A;-1" + Chars.LF + "0002;A;1.5" + Chars.LF + "0003;A;" + Chars.LF + "0004;A;0", TextEncoding.UTF8, True), UUID);
        ThisObject.WmsAddress = PutToTempStorage(GetBinaryDataFromString("sku;warehouse;qty" + Chars.LF + "0001;A;9" + Chars.LF + "0002;A;9" + Chars.LF + "0003;A;9" + Chars.LF + "0004;A;1", TextEncoding.UTF8, True), UUID);
        Reconcile(Undefined);
        probes = probes + "NEGATIVE FRACTION EMPTY AND ZERO" + Chars.LF + GetReport() + Chars.LF;
        // Restore the original files for the final visible form.
        ThisObject.KaAddress = PutToTempStorage(New BinaryData(directory + "/" + ThisObject.KaName), UUID);
        ThisObject.WmsAddress = PutToTempStorage(New BinaryData(directory + "/" + ThisObject.WmsName), UUID);
        Reconcile(Undefined);
        document = New TextDocument;
        info = New SystemInfo;
        document.SetText("1C:Enterprise " + String(info.AppVersion) + Chars.LF
            + "RUN 1" + Chars.LF + firstReport + Chars.LF + "RUN 2" + Chars.LF + secondReport
            + Chars.LF + "REPEAT IDENTICAL: " + String(firstReport = secondReport)
            + Chars.LF + probes + "RESTORED" + Chars.LF + GetReport());
        document.Write(directory + "/report-1c.txt", TextEncoding.UTF8);
    Except
        Message(ErrorDescription());
    EndTry;
EndProcedure

&AtServer
Function GetReport()
    result = ThisObject.Summary + Chars.LF + "sku;warehouse;ka;wms;delta;reason" + Chars.LF;
    For Each row In ThisObject.Differences Do
        result = result + row.sku + ";" + row.warehouse + ";" + row.ka + ";" + row.wms + ";" + row.delta + ";" + row.reason + Chars.LF;
    EndDo;
    result = result + "ERRORS: file;sku;warehouse;reason" + Chars.LF;
    For Each row In ThisObject.Errors Do
        result = result + row.file + ";" + row.sku + ";" + row.warehouse + ";" + row.reason + Chars.LF;
    EndDo;
    Return result;
EndFunction
